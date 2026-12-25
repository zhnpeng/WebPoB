import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSamplePoe2Build, getBaseItemStats, getGemsForGame, instantiateUniqueItem, lookupBaseNameZh, POE2_RENAMED_BASES_1_0, registerBaseItems, registerGemsData, registerLocaleOverlay, registerPoe2RunesData, resolveBaseItemName } from '@webpob/data';
import { formatItemToPobText, parseItemText } from '../itemParser.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';

const read = (name: string) => JSON.parse(fs.readFileSync(new URL(`../../../../apps/web/public/data/${name}.json`, import.meta.url), 'utf8'));
const bases = read('poe2-bases');
const uniques = read('poe2-uniques');
beforeAll(() => {
  registerBaseItems(bases);
  registerLocaleOverlay('poe2', 'zh-TW', read('poe2-i18n-zh-TW'));
  registerPoe2RunesData(read('poe2-runes'));
  registerGemsData('poe2', read('poe2-gems'));
});

describe('PoB2 #2725 historical base imports', () => {
  it('pins all 1,861 CN equipment base labels', () => {
    const labels = Object.fromEntries(Object.entries(bases.bases as Record<string, { zh: string }>).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([en, entry]) => [en, entry.zh]));
    expect(Object.keys(labels)).toHaveLength(1861);
    expect(createHash('sha256').update(JSON.stringify(labels)).digest('hex'))
      .toBe('0f994fcddfd9645759726249b3192540b3cd0e9af472acbebfd79083a2d8bc98');
    for (const zh of Object.values(labels)) expect(zh).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
  });

  it.each([
    ['Adorned Coat', '华丽外套', '铠装背心'],
    ['Oracular Focus', '神谕法器', '玛格思法器'],
    ['Druidic Staff', '德鲁伊长杖', '鬼灵长杖'],
    ['Phantom Kris', '幻影匕首', '幻影短剑'],
    ['Enriched Crimson Amulet', '凝血赤红项链', '浓郁赤红项链'],
    ['Enriched Bloodstone Amulet', '凝血血岩项链', '浓郁血石项链'],
  ])('displays official %s and imports both official and legacy CN names', (en, official, previous) => {
    expect(lookupBaseNameZh(en!, 'poe2')).toBe(official);
    for (const zh of [official!, previous!]) {
      expect(resolveBaseItemName(zh, 'poe2')).toBe(en);
      expect(parseItemText(`Rarity: Normal\n${zh}`, 'cn-base', 'poe2')?.baseName).toBe(en);
    }
  });

  it('distinguishes Robust Crossbow (强固战弩) from Sturdy Crossbow (坚固战弩)', () => {
    expect(lookupBaseNameZh('Robust Crossbow', 'poe2')).toBe('强固战弩');
    expect(lookupBaseNameZh('Sturdy Crossbow', 'poe2')).toBe('坚固战弩');
    expect(resolveBaseItemName('强固战弩', 'poe2')).toBe('Robust Crossbow');
    expect(resolveBaseItemName('坚固战弩', 'poe2')).toBe('Sturdy Crossbow');
  });

  it('disambiguates same-class Tencent CN homonym bases consistently with Item Class clipboard headers', () => {
    const sword = parseItemText('Item Class: Two Hand Swords\nRarity: Normal\n弧刃长剑', 'homonym-sword', 'poe2');
    expect(sword?.baseName).toBe('Arced Longsword');
    expect(sword?.weaponStats).toMatchObject({ physicalMin: 31, physicalMax: 58, attacksPerSecond: 1.35 });

    const mace = parseItemText('Item Class: One Hand Maces\nRarity: Normal\n强盗之锤', 'homonym-mace', 'poe2');
    expect(mace?.baseName).toBe('Brigand Mace');
    expect(mace?.weaponStats).toMatchObject(getBaseItemStats('Brigand Mace', 0, 'poe2')!.weapon!);
  });

  it.each([
    ['行家符文', '灵巧符文', 'Adept Rune'],
    ['阿兹里的敏捷灵核', '阿兹里的迅捷灵魂核心', "Atziri's Soul Core of Alacrity"],
    ['拂烬之遗产', '传承·拂烬', 'Legacy of Ashrend'],
    ['沉默之雷之遗产', '传承·沉默之雷', 'Legacy of Mjölner'],
  ])('canonicalizes official socketable %s and its old CN alias in item and XML imports', (official, previous, en) => {
    for (const label of [official, previous]) {
      const item = parseItemText(`Rarity: Normal\nRunic Fork\nRune: ${label}`, 'cn-rune', 'poe2')!;
      expect(item.runes).toEqual([en]);
      const build = createSamplePoe2Build();
      build.items = { 'cn-rune': item };
      build.equipped = { 'Weapon 1': 'cn-rune' };
      expect(Object.values(xmlToBuild(buildToPobXml(build)).items)[0]?.runes).toEqual([en]);
    }
  });
  it.each([
    ['Rare\nPhoenix Shell\nArmoured Vest', 'Adorned Coat'],
    ['Normal\nSuperior Mail Coat', 'Belted Coat'],
    ['Magic\nSturdy Torment Jacket of the Fox', 'Reckoner Jacket'],
    ['Magic\nSturdy Runemastered Torment Jacket of the Fox', 'Runemastered Reckoner Jacket'],
    ['Unique\nArmoured Vest\nUnidentified', 'Adorned Coat'],
  ])('canonicalizes %s without replacing historical modifiers', (header, canonical) => {
    const item = parseItemText(`Rarity: ${header}\nImplicits: 1\n30% increased Elemental Ailment Threshold\n+37 to maximum Life`, 'legacy', 'poe2')!;
    expect(item.baseName).toBe(canonical);
    expect(item.implicits).toEqual(['30% increased Elemental Ailment Threshold']);
    expect(item.explicits).toEqual(['+37 to maximum Life']);
    const exported = formatItemToPobText(item, 'poe2');
    expect(exported).toContain(canonical);
    const again = parseItemText(exported, 'legacy', 'poe2')!;
    expect(again.baseName).toBe(canonical);
    expect(again.implicits).toEqual(item.implicits);
    expect(again.explicits).toEqual(item.explicits);
  });

  it.each(Object.entries(POE2_RENAMED_BASES_1_0))('resolves old EN base %s and its stats to %s', (old, canonical) => {
    expect(bases.bases[old]).toBeUndefined();
    expect(resolveBaseItemName(old, 'poe2')).toBe(canonical);
    expect(getBaseItemStats(old, 0, 'poe2')).toEqual(getBaseItemStats(canonical, 0, 'poe2'));
    expect(resolveBaseItemName(`Sturdy ${old} of the Fox`, 'poe2')).toBe(canonical);
  });

  it.each([
    ['铠装背心', 'Adorned Coat'], ['裝甲背心', 'Adorned Coat'],
    ['磨难外衣', 'Reckoner Jacket'], ['苦難外衣', 'Reckoner Jacket'],
    ['覆甲帽', 'Plumed Cap'], ['符文师匠磨难外衣', 'Runemastered Reckoner Jacket'],
  ])('preserves old CN/TW alias %s', (name, canonical) => {
    expect(resolveBaseItemName(name, 'poe2')).toBe(canonical);
  });

  it('recomputes old XML defences from 1.0 while retaining historical mods', () => {
    const item = parseItemText('Rarity: Rare\nPhoenix Shell\nTorment Jacket\nEvasion: 248\nEnergy Shield: 76\nImplicits: 1\n30% increased Elemental Ailment Threshold\n+37 to maximum Life', 'legacy', 'poe2')!;
    expect(item.localStatsPrecomputed).toBe(false);
    expect(getBaseItemStats(item.baseName, 0, 'poe2')?.armour).toMatchObject({ evasion: 234, energyShield: 72 });
    const build = createSamplePoe2Build();
    build.items = { legacy: item }; build.equipped = { 'Body Armour': 'legacy' };
    const again = Object.values(xmlToBuild(buildToPobXml(build)).items)[0]!;
    expect(again.baseName).toBe('Reckoner Jacket');
    expect(again.implicits).toEqual(item.implicits);
    expect(again.explicits).toEqual(item.explicits);
    expect(again.localStatsPrecomputed).toBe(false);
  });
});

// Pinned upstream TestItemParse_spec.lua:1113-1183, including unscalable clipboard annotations.
const pasted = `Item Class: Wands
Rarity: Unique
Runeseeker's Call
Runic Fork
--------
Quality: +20% (augmented)
--------
Requires: Level 90 (unmet)
--------
Sockets: S S S S S
--------
Item Level: 86
--------
Gain 192% of Damage as Extra Lightning Damage (rune)
Remnants you create have 75% reduced effect (rune)
Remnants can be collected from 150% further away (rune)
--------
Grants Skill: Level 20 The Stars Answer
--------
{ Unique Modifier }
Only Runes can be Socketed in this item — Unscalable Value
{ Unique Modifier }
200% increased effect of Socketed Runes — Unscalable Value
--------
Smithed from ancient metal
wrought from the very stars.
It is a means to call upon them,
for one capable of wielding it.
--------
Corrupted`;

describe('pasted Runeseeker rune recovery', () => {
  it('retains the distinction between raw and settled rune lines on export', () => {
    for (const tags of ['{rune}', '{enchant}{rune}']) {
      const item = parseItemText(`Rarity: Rare\nTest\nRunic Fork\nRune: Lesser Desert Rune\nImplicits: 1\n${tags}Gain 12% of Damage as Extra Fire Damage\n200% increased effect of Socketed Runes`, 'raw-rune', 'poe2')!;
      expect(formatItemToPobText(item, 'poe2')).toContain(`\n${tags}Gain 12% of Damage as Extra Fire Damage`);
    }
  });
  it.each(['Requires: Level 90 (unmet)', 'Requires Level 90'])('recovers five runes and %s losslessly', requirement => {
    const item = parseItemText(pasted.replace('Requires: Level 90 (unmet)', requirement), 'runes', 'poe2')!;
    expect(item.levelReq).toBe(90);
    expect(item.socketCount).toBe(5);
    expect(item.runes?.filter(n => n === 'Greater Storm Rune')).toHaveLength(4);
    expect(item.runes?.filter(n => n === 'Rune of Reach')).toHaveLength(1);
    expect(item.explicits).toContain('200% increased effect of Socketed Runes');
    expect(item.explicits.join('\n')).not.toContain('Unscalable Value');
    const text = formatItemToPobText(item, 'poe2');
    expect(text.match(/^Rune:/gm)).toHaveLength(5);
    expect(text).toContain('LevelReq: 90');
    expect(text).toContain('{enchant}{rune}Gain 192% of Damage as Extra Lightning Damage');
    const again = parseItemText(text, 'runes', 'poe2')!;
    expect(again.runes).toEqual(item.runes);
    expect(again.implicits).toEqual(item.implicits);
    expect(again.explicits).toEqual(item.explicits);
    expect(again.implicits).toContain('Gain 192% of Damage as Extra Lightning Damage');
  });
});

describe('1.0 unique picker instantiation', () => {
  it.each([
    ["Hyrri's Ire", 'Adorned Coat'], ['Vis Mortis', "Scholar's Raiment"],
    ['Sands of Silk', 'Shrouded Vest'], ["Runeseeker's Call", 'Runic Fork'], ["Voll's Protector", 'Plated Vestments'],
  ])('hydrates %s on %s', (name, baseName) => {
    const entry = uniques.uniques.find((u: { en: string }) => u.en === name)!;
    const item = instantiateUniqueItem('poe2', entry, 20);
    expect(item.baseName).toBe(baseName);
    expect(item.armourStats).toEqual(getBaseItemStats(baseName, 0, 'poe2')?.armour);
    expect(item.weaponStats).toEqual(getBaseItemStats(baseName, 0, 'poe2')?.weapon);
    expect(item.implicits).toEqual(entry.i ?? []);
    if (name === "Hyrri's Ire") expect(item.implicits).toEqual(['You are Immune to Bleeding']);
    if (name === "Runeseeker's Call") expect(item.socketCount).toBe(5);
    if (name === 'Sands of Silk') {
      const rolled = parseItemText(formatItemToPobText(item, 'poe2'), item.id, 'poe2')!;
      const skillName = rolled.implicits[0]!.replace(/^Grants Skill: Level \d+ /, '');
      expect(getGemsForGame('poe2').find(gem => gem.name.en === skillName)?.id).toBe('poe2_sandblink');
    }
  });
});

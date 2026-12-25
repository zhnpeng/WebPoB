import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Item, Locale } from '@webpob/core';
import { buildToPobXml, decodePobCodeToXml, encodeBuildToPobCode, formatItemToPobText, xmlToBuild } from '@webpob/codec';
import { calculateBuild } from '@webpob/calc';
import { uniqueVariantOptions } from '@webpob/craft';
import {
  createEmptyBuild,
  getUniquesForGame,
  instantiateUniqueItem,
  registerBaseItems,
  registerCraftMods,
  registerUniques,
  type CompactBaseItemsPayload,
  type CompactCraftModsPayload,
  type CompactUniquesPayload,
} from '@webpob/data';
import { registerOfficialItemTemplates } from '@webpob/i18n';
import { ItemsTab } from '../../components/ItemsTab';
import { Poe1UniqueWorkbenchPanel } from '../../components/poe1/Poe1UniqueWorkbenchPanel';
import {
  applyPoe1UniqueVariant,
  extractPoe1UniqueRolls,
  getPoe1UniqueCorruptedChoices,
  getPoe1UniqueVariantState,
  savePoe1UniqueItem,
} from './poe1UniqueWorkbench';

const store = vi.hoisted(() => ({
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  locale: 'en' as Locale,
  treeRevision: 0,
  buildSessionEpoch: 0,
  addItem: vi.fn(),
  transformBuild: vi.fn(),
  updateItem: vi.fn(),
  equipItem: vi.fn(),
  unequipSlot: vi.fn(),
  socketJewel: vi.fn(),
  toggleFlaskActive: vi.fn(),
  setBuildMeta: vi.fn(),
  switchItemSet: vi.fn(),
  addItemSet: vi.fn(),
  deleteItemSet: vi.fn(),
  openCraftingBench: vi.fn(),
}));
vi.mock('../../store/useWebPobStore', () => ({
  useWebPobStore: Object.assign(() => store, { getState: () => store }),
  weaponComparisonSlot: (_build: Build, slot: string) => slot,
}));

function readDataJson<T>(file: string): T {
  return JSON.parse(
    readFileSync(new URL(`../../../public/data/${file}`, import.meta.url), 'utf8'),
  ) as T;
}

beforeAll(() => {
  registerOfficialItemTemplates(readDataJson('i18n-item-templates.json'));
  registerBaseItems(readDataJson<CompactBaseItemsPayload>('poe1-bases.json'));
  registerCraftMods(readDataJson<CompactCraftModsPayload>('poe1-craft-mods.json'));
  registerUniques(readDataJson<CompactUniquesPayload>('poe1-uniques.json'));
});

function instantiateCatalogUnique(name: string): Item {
  const entry = getUniquesForGame('poe1').find((u) => u.en === name);
  if (!entry) throw new Error(`Missing PoE 1 unique ${name}`);
  return instantiateUniqueItem('poe1', entry);
}

function roundTripUnique(item: Item) {
  const build = createEmptyBuild('poe1');
  build.items[item.id] = item;
  const xml = buildToPobXml(build);
  const restored = Object.values(xmlToBuild(xml).items).find(it => it.name === item.name)!;
  return { xml, restored };
}

describe('PoE 1 Unique variant and Catalyst edits', () => {
  it.each([
    ['Lethal Pride', 'Commanded leadership over 12345 warriors under Akoya', 'Kaom'],
    ['Brutal Restraint', 'Denoted service of 6789 dekhara in the akhara of Balbala', 'Asenath'],
    ['Elegant Hubris', 'Commissioned 12340 coins to commemorate Caspiro', 'Cadiro'],
    ['Glorious Vanity', 'Bathed in the blood of 3759 sacrificed in the name of Mazcotl', 'Doryani'],
    ['Heroic Tragedy', 'Remembrancing 5678 songworthy deeds by the line of Medved', 'Vorana'],
  ] as const)('preserves the exact %s seed and Radius through a Conqueror change and XML', (name, source, target) => {
    const item = instantiateCatalogUnique(name);
    const expected = source.replace(/\w+$/, target);
    const switched = applyPoe1UniqueVariant({
      ...item, explicits: [source, item.explicits[1]!, 'Historic'], rawText: 'Radius: Large',
    }, 'variant-1', 'Jewel');
    expect(switched.explicits).toEqual([expected, item.explicits[1], 'Historic']);
    expect(switched.rawText).toContain('Radius: Large');
    expect(formatItemToPobText(switched)).toContain('Radius: Large');
    const { restored } = roundTripUnique(switched);
    expect(restored.explicits).toContain(expected);
    expect(restored.rawText).toContain('Radius: Large');
  });

  it('edits two Militant Faith Devotion lines independently of the seed and all Conquerors', () => {
    const seed = 'Carved to glorify 3691 new faithful converted by High Templar Dominus';
    const conquered = 'Passives in radius are Conquered by the Templars';
    const totem = '4% increased Totem Damage per 10 Devotion';
    const area = '4% increased Area Damage per 10 Devotion';
    const brand = '4% increased Brand Damage per 10 Devotion';
    const item = {
      ...instantiateCatalogUnique('Militant Faith'), rawText: 'Radius: Large',
      explicits: [seed, conquered, totem, area], variant: 2, variantAlts: [5, 8],
    };
    const switched = applyPoe1UniqueVariant(item, 'variant-6', 'Jewel');
    expect(switched.explicits).toEqual([seed, conquered, brand, area]);
    expect(switched).toMatchObject({ variant: 2, variantAlts: [6, 8] });
    const second = applyPoe1UniqueVariant(switched, 'variant-5', 'Jewel', 1);
    const changed = applyPoe1UniqueVariant(second, 'variant-4', 'Jewel');
    expect(changed.explicits).toEqual([seed.replace('Dominus', 'Maxarius'), conquered, brand, totem]);
    const { restored } = roundTripUnique(changed);
    expect(restored.explicits).toEqual(changed.explicits);
    expect(restored.rawText).toContain('Radius: Large');
    expect(restored).toMatchObject({ variant: 4, variantAlts: [6, 5] });
    const html = renderToStaticMarkup(createElement(Poe1UniqueWorkbenchPanel, { item: restored, slot: 'Jewel' }));
    expect(html).toContain('data-testid="poe1-unique-devotion-select-1"');
    for (const id of [4, 6, 5]) expect(html).toContain(`value="variant-${id}" selected=""`);
  });

  it('exposes all historical records, preserves Selected Version across shares, and isolates Current templates', () => {
    const shareRoundTrip = (item: Item) => {
      const build = createEmptyBuild('poe1');
      build.items[item.id] = item;
      const code = encodeBuildToPobCode(build);
      const xml = decodePobCodeToXml(code);
      const restored = Object.values(xmlToBuild(xml).items).find((it) => it.name === item.name)!;
      return { code, xml, restored };
    };

    const entries = getUniquesForGame('poe1').filter(entry => entry.legacyVersions?.length);
    expect(entries).toHaveLength(7);
    expect(entries.flatMap(entry => entry.legacyVersions!)).toHaveLength(14);
    for (const entry of entries) {
      const item = { ...instantiateUniqueItem('poe1', entry), variant: 1, selectedVariant: 1 };
      for (const version of entry.legacyVersions!) {
        const selected = applyPoe1UniqueVariant(item, version.id);
        expect(selected.variant).toBeUndefined();
        expect(selected.selectedVariant).toBeUndefined();
        expect(selected.explicits).toHaveLength(version.e.length);
        expect(getPoe1UniqueVariantState(selected)?.currentVariantId).toBe(version.id);
        expect(uniqueVariantOptions(entry, selected, true)?.currentVariantId).toBe(version.id);

        const firstShare = shareRoundTrip(selected);
        expect(firstShare.xml).not.toMatch(/<Item [^>]*variant="/);
        expect(firstShare.restored.rawText).toMatch(new RegExp(`^Selected Version:\\s*${version.id.replace('version-', '')}$`, 'm'));
        expect(getPoe1UniqueVariantState(firstShare.restored)?.currentVariantId).toBe(version.id);
        expect(uniqueVariantOptions(entry, firstShare.restored, true)?.currentVariantId).toBe(version.id);

        if (entry.en === "Rotmother's Mutiny" && version.id === 'version-1') {
          const lightRow = extractPoe1UniqueRolls(firstShare.restored, 'Amulet').rows.find(r =>
            r.template.includes('increased Light Radius'),
          );
          expect(lightRow?.template).toBe('(25-75)% increased Light Radius');
        }
        if (entry.en === 'Femurs of the Saints') {
          const extractedFemurs = extractPoe1UniqueRolls(firstShare.restored, 'Weapon 1');
          const levelRow = extractedFemurs.rows.find(r => r.text.includes('Level of Socketed Minion Gems'));
          expect(levelRow?.template).toBe('+2 to Level of Socketed Minion Gems');
          expect(levelRow?.roll).toBeUndefined();
          const maxedRows = extractedFemurs.rows.map(r => (r.roll !== undefined ? { ...r, roll: 100 } : r));
          const savedMax = savePoe1UniqueItem(firstShare.restored, { slot: 'Weapon 1', rows: maxedRows });
          expect(savedMax.explicits[0]).toBe('+2 to Level of Socketed Minion Gems');
        }

        const resaved = savePoe1UniqueItem(firstShare.restored);
        expect(resaved.variant).toBeUndefined();
        expect(resaved.selectedVariant).toBeUndefined();
        const secondShare = shareRoundTrip(resaved);
        expect(secondShare.xml).not.toMatch(/<Item [^>]*variant="/);
        expect(getPoe1UniqueVariantState(secondShare.restored)?.currentVariantId).toBe(version.id);
        expect(uniqueVariantOptions(entry, secondShare.restored, true)?.currentVariantId).toBe(version.id);
      }
    }

    // Current must use isolated latest-version templates without stacking historical modifiers
    for (const [name, expectedExplicits] of [
      [
        "Eber's Unification",
        [
          'Trigger Level 10 Void Gaze when you use a Skill',
          '165% increased Energy Shield',
          '+65 to maximum Mana',
          '50% increased Stun and Block Recovery',
          'Gain 6% of Elemental Damage as Extra Chaos Damage',
        ],
      ],
      [
        "Atziri's Acuity",
        [
          '+70 to Intelligence',
          '50% increased Global Critical Strike Chance',
          '210% increased Armour',
          '+67 to maximum Life',
          'You cannot Regenerate or Recoup Life',
          'Life Leech from Critical Strikes is instant',
        ],
      ],
      [
        "Replica Atziri's Acuity",
        [
          '+70 to Intelligence',
          '50% increased Global Critical Strike Chance',
          '210% increased Armour',
          '+67 to maximum Life',
          "You have Perfect Agony if you've dealt a Critical Strike recently",
        ],
      ],
    ] as const) {
      const fresh = instantiateCatalogUnique(name);
      expect(fresh.explicits).toEqual(expectedExplicits);
      const legacy = applyPoe1UniqueVariant(fresh, 'version-1');
      const current = applyPoe1UniqueVariant({ ...legacy, variant: 3, selectedVariant: 3 }, 'current');
      expect(current.variant).toBeUndefined();
      expect(current.selectedVariant).toBeUndefined();
      expect(current.explicits).toEqual(expectedExplicits);
      expect(getPoe1UniqueVariantState(current)?.currentVariantId).toBe('current');
      const sharedCurrent = shareRoundTrip(current);
      expect(sharedCurrent.xml).not.toMatch(/<Item [^>]*variant="/);
      expect(sharedCurrent.restored.explicits).toEqual(expectedExplicits);
      expect(getPoe1UniqueVariantState(sharedCurrent.restored)?.currentVariantId).toBe('current');
    }

    // Calculation regression: Lv.90 Witch with only Eber's Unification after Pre 3.5.0 -> Current -> share -> import
    const ebersCurrent = applyPoe1UniqueVariant(
      applyPoe1UniqueVariant(instantiateCatalogUnique("Eber's Unification"), 'version-1'),
      'current',
    );
    const witchBuild = createEmptyBuild('poe1');
    witchBuild.classId = 'Witch';
    witchBuild.level = 90;
    witchBuild.items[ebersCurrent.id] = ebersCurrent;
    witchBuild.equipped.Helmet = ebersCurrent.id;
    expect(Math.round(calculateBuild(witchBuild).defence.energyShield)).toBe(302);
    const reimportedWitch = xmlToBuild(decodePobCodeToXml(encodeBuildToPobCode(witchBuild)));
    expect(Math.round(calculateBuild(reimportedWitch).defence.energyShield)).toBe(302);
  });

  it('changes fixed values and incompatible legacy ranges even when the stat names match', () => {
    const voices = applyPoe1UniqueVariant(instantiateCatalogUnique('Voices'), 'variant-2', 'Jewel');
    expect(voices.explicits).toContain('Adds 3 Small Passive Skills which grant nothing');
    const early = applyPoe1UniqueVariant(instantiateCatalogUnique("Atziri's Acuity"), 'version-2');
    const late = applyPoe1UniqueVariant(early, 'version-3');
    expect(early.explicits).toContain('30% increased Global Critical Strike Chance');
    expect(late.explicits).toContain('50% increased Global Critical Strike Chance');
  });

  it('keeps exact wide-range rolls across unrelated Catalyst and variant edits', () => {
    const accuracy = '+733 to Accuracy Rating';
    const evasion = '+917 to Evasion Rating';
    const item = {
      ...instantiateCatalogUnique("Hinekora's Sight"), implicits: ['+14 to all Attributes'],
      explicits: [accuracy, evasion, 'Cannot be Blinded', 'Prevent +5% of Suppressed Spell Damage'],
    };
    const scaled = savePoe1UniqueItem(item, {
      slot: 'Amulet', catalyst: 'Intrinsic', catalystQuality: 20, rows: extractPoe1UniqueRolls(item).rows,
    });
    expect(scaled.explicits).toEqual(item.explicits);
    expect(scaled.implicits).toEqual(['+16 to all Attributes']);
    const legacy = applyPoe1UniqueVariant(scaled, 'variant-2');
    expect(legacy.implicits).toEqual(scaled.implicits);
    expect(legacy.explicits).toEqual(['Prevent +3% of Suppressed Spell Damage', accuracy, evasion, 'Cannot be Blinded']);
    expect(savePoe1UniqueItem(legacy, { catalyst: '' }).explicits).toEqual(legacy.explicits);
  });
});

describe('PoE 1 Unique Workbench engine & safety contract (PART 4)', () => {
  it('switches variants from enriched poe1-uniques.json while preserving UNIQUE rarity, name, influences, and anoints', () => {
    const anvil = instantiateCatalogUnique('The Anvil');
    const variantState = getPoe1UniqueVariantState(anvil);
    expect(variantState).not.toBeNull();
    expect(variantState!.variants.length).toBeGreaterThanOrEqual(2);

    const prepared = savePoe1UniqueItem(
      { ...anvil, implicits: [...anvil.implicits, 'Allocates Charisma'] },
      { slot: 'Amulet', influences: ['Shaper', 'Elder'] },
    );
    const firstVariantId = variantState!.variants[0]!.id;
    const switched = applyPoe1UniqueVariant(prepared, firstVariantId, 'Amulet');
    expect(switched.rarity).toBe('UNIQUE');
    expect(switched.name).toBe('The Anvil');
    expect(switched.variant).toBe(variantState!.variants[0]!.variant ?? 1);
    expect(switched.implicits).toContain('Allocates Charisma');
    expect(switched.rawText).toContain('Shaper Item');
    expect(switched.rawText).toContain('Elder Item');
  });

  it('interpolates Divine rolls from ir/er ranges at 0%, 50%, and 100% cleanly', () => {
    const anvil = instantiateCatalogUnique('The Anvil');
    const { rows } = extractPoe1UniqueRolls(anvil, 'Amulet');
    const strRow = rows.find((r) => r.implicit && r.template.includes('to Strength'));
    const armourRow = rows.find((r) => !r.implicit && r.template.includes('to Armour'));
    expect(strRow?.roll).toBeDefined();
    expect(armourRow?.roll).toBeDefined();

    const minSaved = savePoe1UniqueItem(anvil, {
      slot: 'Amulet',
      rows: rows.map((r) => (r.roll !== undefined ? { ...r, roll: 0 } : r)),
    });
    const maxSaved = savePoe1UniqueItem(anvil, {
      slot: 'Amulet',
      rows: rows.map((r) => (r.roll !== undefined ? { ...r, roll: 100 } : r)),
    });
    expect(minSaved.rarity).toBe('UNIQUE');
    expect(maxSaved.rarity).toBe('UNIQUE');
    expect(minSaved.implicits).toContain('+20 to Strength');
    expect(maxSaved.implicits).toContain('+30 to Strength');
    expect(minSaved.explicits).toContain('+400 to Armour');
    expect(maxSaved.explicits).toContain('+500 to Armour');
  });

  it('scales PoE 1 Unique jewellery with fixed Catalyst tag groups without double-scaling and keeps quality 0 on rings/amulets/belts/quivers', () => {
    const anvil = instantiateCatalogUnique('The Anvil');
    const { rows } = extractPoe1UniqueRolls(anvil, 'Amulet');
    const maxRows = rows.map((r) => (r.roll !== undefined ? { ...r, roll: 100 } : r));

    // Intrinsic +20% scales +30 to Strength -> +36 to Strength; quality forced to 0 on Amulet
    const withIntrinsic = savePoe1UniqueItem(anvil, {
      slot: 'Amulet',
      rows: maxRows,
      quality: 20,
      catalyst: 'Intrinsic',
      catalystQuality: 20,
    });
    expect(withIntrinsic.quality).toBe(0);
    expect(withIntrinsic.catalyst).toBe('Intrinsic');
    expect(withIntrinsic.catalystQuality).toBe(20);
    expect(withIntrinsic.implicits).toContain('+36 to Strength');

    // Tempering +20% scales +500 to Armour -> +600 to Armour (fixed defences tag group!)
    const withTempering = savePoe1UniqueItem(anvil, {
      slot: 'Amulet',
      rows: maxRows,
      catalyst: 'Tempering',
      catalystQuality: 20,
    });
    expect(withTempering.explicits).toContain('+600 to Armour');
    // Re-saving does not double-scale
    const resaved = savePoe1UniqueItem(withTempering, { slot: 'Amulet' });
    expect(resaved.explicits).toContain('+600 to Armour');
    expect(resaved.rarity).toBe('UNIQUE');
  });

  it('supports 0, 1, or 2 corrupted implicits (Double Corrupt), preserves anoints, and restores native base implicit when cleared', () => {
    const anvil = instantiateCatalogUnique('The Anvil');
    const choices = getPoe1UniqueCorruptedChoices(anvil, 'Amulet');
    expect(choices.length).toBeGreaterThanOrEqual(2);
    const first = choices[0]!;
    const second = choices.find((c) => c.group !== first.group)!;

    const withAnoint = { ...anvil, implicits: [...anvil.implicits, 'Allocates Charisma'] };
    const doubleCorrupt = savePoe1UniqueItem(withAnoint, {
      slot: 'Amulet',
      corrupted: true,
      corruptedImplicits: [
        {
          familyId: first.id,
          tierId: first.tiers[0]!.id,
          group: first.group,
          template: first.tiers[0]!.template,
          tags: first.modTags,
          roll: 50,
        },
        {
          familyId: second.id,
          tierId: second.tiers[0]!.id,
          group: second.group,
          template: second.tiers[0]!.template,
          tags: second.modTags,
          roll: 50,
        },
      ],
    });
    expect(doubleCorrupt.corrupted).toBe(true);
    expect(doubleCorrupt.rarity).toBe('UNIQUE');
    expect(doubleCorrupt.implicits).toContain('Allocates Charisma');
    expect(doubleCorrupt.implicits.length).toBeGreaterThanOrEqual(3);
    expect(doubleCorrupt.rawText).toContain('Corrupted');

    // Clearing corrupted implicits restores native +Strength base implicit
    const cleaned = savePoe1UniqueItem(doubleCorrupt, {
      slot: 'Amulet',
      corrupted: false,
      corruptedImplicits: [],
    });
    expect(cleaned.corrupted).toBeUndefined();
    expect(cleaned.implicits.some((l) => /to Strength/i.test(l))).toBe(true);
    expect(cleaned.implicits).toContain('Allocates Charisma');
  });

  it('persists PoE 1 Influence headers (max 2) and R-G-B-W-A Sockets so calc counts them accurately', () => {
    const shavs = instantiateCatalogUnique("Shavronne's Wrappings");
    const edited = savePoe1UniqueItem(shavs, {
      slot: 'Body Armour',
      quality: 28,
      influences: ['Shaper', 'Crusader'],
      sockets: 'R-G-B-W-B-B',
    });
    expect(edited.rarity).toBe('UNIQUE');
    expect(edited.name).toBe("Shavronne's Wrappings");
    expect(edited.quality).toBe(28);
    expect(edited.sockets).toBe('R-G-B-W-B-B');
    expect(edited.socketCount).toBe(6);
    expect(edited.rawText).toContain('Shaper Item');
    expect(edited.rawText).toContain('Crusader Item');
    expect(edited.rawText).toContain('Sockets: R-G-B-W-B-B');

    const build = createEmptyBuild('poe1');
    build.items[edited.id] = edited;
    build.equipped['Body Armour'] = edited.id;
    const output = calculateBuild(build);
    expect(output.defence.energyShield).toBeGreaterThan(0);
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)(
    'routes PoE 1 Unique in ItemsTab exclusively to Poe1UniqueWorkbenchPanel (never RareWorkbenchPanel) in %s',
    (locale) => {
      const shavs = instantiateCatalogUnique("Shavronne's Wrappings");
      const build = createEmptyBuild('poe1');
      build.items[shavs.id] = shavs;
      build.equipped['Body Armour'] = shavs.id;
      Object.assign(store, { locale, build, calc: calculateBuild(build) });

      // Direct render of Poe1UniqueWorkbenchPanel for Body Armour (shows Quality & Sockets, hides Catalyst)
      const bodyHtml = renderToStaticMarkup(
        createElement(Poe1UniqueWorkbenchPanel, { item: shavs, slot: 'Body Armour' }),
      );
      expect(bodyHtml).toContain('data-testid="poe1-unique-workbench"');
      expect(bodyHtml).toContain('data-testid="poe1-unique-quality-section"');
      expect(bodyHtml).toContain('data-testid="poe1-unique-sockets-section"');
      expect(bodyHtml).toContain('data-testid="poe1-unique-influences-section"');
      expect(bodyHtml).not.toContain('data-testid="poe1-unique-catalyst-section"');

      // Corrupted implicit dropdown MUST be populated with real corrupted:* options (not empty due to reference equality)
      const corruptedShavs = savePoe1UniqueItem(shavs, { slot: 'Body Armour', corrupted: true });
      const corruptHtml = renderToStaticMarkup(
        createElement(Poe1UniqueWorkbenchPanel, { item: corruptedShavs, slot: 'Body Armour' }),
      );
      expect(corruptHtml).toContain('data-testid="poe1-unique-corrupt-implicit-0"');
      expect(corruptHtml).toMatch(/<option value="corrupted:/);

      // Direct render for Amulet (shows Catalyst & Variant, hides Quality & Sockets)
      const anvil = instantiateCatalogUnique('The Anvil');
      const amuletHtml = renderToStaticMarkup(
        createElement(Poe1UniqueWorkbenchPanel, { item: anvil, slot: 'Amulet', onAnoint: () => {} }),
      );
      expect(amuletHtml).toContain('data-testid="poe1-unique-variant-select"');
      expect(amuletHtml).toContain('data-testid="poe1-unique-catalyst-section"');
      expect(amuletHtml).toContain('data-testid="poe1-unique-anoint-btn"');
      expect(amuletHtml).not.toContain('data-testid="poe1-unique-quality-section"');
      expect(amuletHtml).not.toContain('data-testid="poe1-unique-sockets-section"');

      // ItemsTab routing: equipped PoE 1 Unique in Weapon 1 MUST render Poe1UniqueWorkbenchPanel, NEVER RareWorkbenchPanel
      const tabBuild = createEmptyBuild('poe1');
      const weaponUnique = getUniquesForGame('poe1').find((u) => u.s === 'Weapon 1')!;
      const weaponItem = instantiateUniqueItem('poe1', weaponUnique);
      tabBuild.items[weaponItem.id] = weaponItem;
      tabBuild.equipped['Weapon 1'] = weaponItem.id;
      Object.assign(store, { locale, build: tabBuild, calc: calculateBuild(tabBuild) });
      const tabHtml = renderToStaticMarkup(createElement(ItemsTab));
      expect(tabHtml).toContain('data-testid="poe1-unique-workbench"');
      expect(tabHtml).not.toContain('data-testid="rare-workbench"');
    },
  );

  it('prevents Catalyst double-scaling on fixed-value PoE 1 Jewellery Uniques, preserves Synthesised Item, and handles negative Divine rolls cleanly', () => {
    // 1. Presence of Chayula (+60% to Chaos Resistance fixed explicit) + Prismatic 20%
    const chayula = instantiateCatalogUnique('Presence of Chayula');
    const save1 = savePoe1UniqueItem(chayula, { slot: 'Amulet', catalyst: 'Prismatic', catalystQuality: 20 });
    const save2 = savePoe1UniqueItem(save1, { slot: 'Amulet', catalyst: 'Prismatic', catalystQuality: 20 });
    const save3 = savePoe1UniqueItem(save2, { slot: 'Amulet', catalyst: 'Prismatic', catalystQuality: 20 });
    expect(save1.explicits).toContain('+72% to Chaos Resistance');
    expect(save2.explicits).toEqual(save1.explicits);
    expect(save3.explicits).toEqual(save1.explicits);
    // Removing Catalyst restores original +60%
    const cleared = savePoe1UniqueItem(save3, { slot: 'Amulet', catalyst: '', catalystQuality: 0 });
    expect(cleared.explicits).toContain('+60% to Chaos Resistance');

    // 2. Circle of Guilt preserves Synthesised Item header across save
    const synthRing = {
      ...instantiateCatalogUnique('Circle of Guilt'),
      implicits: ['+15% to Cold Resistance'],
      rawText: 'Rarity: UNIQUE\nCircle of Guilt\nIron Ring\nImplicits: 1\n+15% to Cold Resistance\nSynthesised Item',
    };
    const synthSaved = savePoe1UniqueItem(synthRing, { slot: 'Ring 1', catalyst: 'Prismatic', catalystQuality: 20 });
    expect(synthSaved.rawText).toContain('Synthesised Item');
    expect(synthSaved.implicits).toEqual(['+18% to Cold Resistance']);
    const synthSaved2 = savePoe1UniqueItem(synthSaved, { slot: 'Ring 1', catalyst: 'Prismatic', catalystQuality: 20 });
    expect(synthSaved2.implicits).toEqual(['+18% to Cold Resistance']);

    // 3. Ventor's Gamble negative Divine roll produces valid "-25% to Fire Resistance" (never "+-25%")
    const ventors = instantiateCatalogUnique("Ventor's Gamble");
    const extracted = extractPoe1UniqueRolls(ventors, 'Ring 1');
    const minRolledRows = extracted.rows.map((r) => (r.roll !== undefined ? { ...r, roll: 0 } : r));
    const minVentors = savePoe1UniqueItem(ventors, { slot: 'Ring 1', rows: minRolledRows });
    expect(minVentors.explicits.join('\n')).not.toContain('+-');
    expect(minVentors.explicits).toContain('-25% to Fire Resistance');

    // 4. Dream Fragments under Prismatic 20% never overwrites "Cannot be Frozen" across repeated saves
    const dream = instantiateCatalogUnique('Dream Fragments');
    const df1 = savePoe1UniqueItem(dream, { slot: 'Ring 1', catalyst: 'Prismatic', catalystQuality: 20 });
    const df2 = savePoe1UniqueItem(df1, { slot: 'Ring 1' });
    const df3 = savePoe1UniqueItem(df2, { slot: 'Ring 1' });
    expect(df1.explicits).toContain('Cannot be Frozen');
    expect(df2.explicits).toEqual(df1.explicits);
    expect(df3.explicits).toEqual(df1.explicits);

    // 5. Circle of Ambition + Prismatic 20% and Circle of Guilt (+14 Life) + Fertile 20% never double-scale
    const ambition = instantiateCatalogUnique('Circle of Ambition');
    const ca1 = savePoe1UniqueItem(ambition, { slot: 'Ring 1', catalyst: 'Prismatic', catalystQuality: 20 });
    const ca2 = savePoe1UniqueItem(ca1, { slot: 'Ring 1' });
    const ca3 = savePoe1UniqueItem(ca2, { slot: 'Ring 1' });
    expect(ca2.implicits).toEqual(ca1.implicits);
    expect(ca3.implicits).toEqual(ca1.implicits);

    const guiltLife = {
      ...instantiateCatalogUnique('Circle of Guilt'),
      implicits: ['+14 to maximum Life'],
      rawText: 'Rarity: UNIQUE\nCircle of Guilt\nIron Ring\nImplicits: 1\n+14 to maximum Life\nSynthesised Item',
    };
    const gl1 = savePoe1UniqueItem(guiltLife, { slot: 'Ring 1', catalyst: 'Fertile', catalystQuality: 20 });
    const gl2 = savePoe1UniqueItem(gl1, { slot: 'Ring 1' });
    const gl3 = savePoe1UniqueItem(gl2, { slot: 'Ring 1' });
    expect(gl1.implicits).toEqual(['+16 to maximum Life']);
    expect(gl2.implicits).toEqual(gl1.implicits);
    expect(gl3.implicits).toEqual(gl1.implicits);

    // 6. Toggling off the last Influence removes the Influence header from rawText
    const mageblood = instantiateCatalogUnique('Mageblood');
    const mbShaper = savePoe1UniqueItem(mageblood, { slot: 'Belt', influences: ['Shaper'] });
    expect(mbShaper.rawText).toContain('Shaper Item');
    const mbClear = savePoe1UniqueItem(mbShaper, { slot: 'Belt', influences: [] });
    expect(mbClear.rawText).not.toContain('Shaper Item');
  });

  it('preserves exact PoE 1 Timeless Jewel seeds, Radius headers, and untouched wide-range rolls across unrelated edits', () => {
    const lethalPride = {
      ...instantiateCatalogUnique('Lethal Pride'),
      explicits: [
        'Commanded leadership over 14231 warriors under Akoya',
        'Passives in radius are Conquered by the Karui',
        'Historic',
      ],
      rawText: 'Rarity: UNIQUE\nLethal Pride\nTimeless Jewel\nRadius: Large\nImplicits: 0\nCommanded leadership over 14231 warriors under Akoya\nPassives in radius are Conquered by the Karui\nHistoric',
    };
    const lpCorrupt = savePoe1UniqueItem(lethalPride, { slot: 'Jewel', corrupted: true });
    expect(lpCorrupt.explicits).toContain('Commanded leadership over 14231 warriors under Akoya');
    expect(lpCorrupt.rawText).toContain('Radius: Large');
    expect(lpCorrupt.rawText).toContain('Corrupted');

    const elegantHubris = {
      ...instantiateCatalogUnique('Elegant Hubris'),
      explicits: [
        'Commissioned 12340 coins to commemorate Caspiro',
        'Passives in radius are Conquered by the Eternal Empire',
        'Historic',
      ],
      rawText: 'Rarity: UNIQUE\nElegant Hubris\nTimeless Jewel\nRadius: Large\nImplicits: 0\nCommissioned 12340 coins to commemorate Caspiro\nPassives in radius are Conquered by the Eternal Empire\nHistoric',
    };
    const ehCorrupt = savePoe1UniqueItem(elegantHubris, { slot: 'Jewel', corrupted: true });
    expect(ehCorrupt.explicits).toContain('Commissioned 12340 coins to commemorate Caspiro');
    expect(ehCorrupt.rawText).toContain('Radius: Large');

    // Untouched wide-span roll (e.g. Hinekora's Sight +733 Accuracy out of 600-1000) never quantizes on unrelated corruption
    const hinekora = {
      ...instantiateCatalogUnique("Hinekora's Sight"),
      explicits: ['+733 to Accuracy Rating', 'Prevent +10% of Suppressed Spell Damage'],
    };
    const hkCorrupt = savePoe1UniqueItem(hinekora, { slot: 'Amulet', corrupted: true });
    expect(hkCorrupt.explicits).toContain('+733 to Accuracy Rating');
  });

  it.each([
    'Abrasive', 'Tempering', 'Fertile', 'Prismatic', 'Turbulent',
    'Intrinsic', 'Imbued', 'Noxious', 'Accelerating', 'Unstable',
  ])('keeps %s Catalyst saves idempotent across all PoE 1 jewellery Uniques', catalyst => {
    const jewellery = getUniquesForGame('poe1').filter((u) => /^(Ring|Amulet|Belt)/.test(u.s));
    expect(jewellery.length).toBeGreaterThan(250);
    for (const entry of jewellery) {
      const baseItem = instantiateUniqueItem('poe1', entry);
      const slot = entry.s.startsWith('Ring') ? 'Ring 1' : entry.s.startsWith('Belt') ? 'Belt' : 'Amulet';
      const first = savePoe1UniqueItem(baseItem, { slot, catalyst, catalystQuality: 20 });
      const second = savePoe1UniqueItem(first, { slot });
      expect(second.implicits, entry.en).toEqual(first.implicits);
      expect(second.explicits, entry.en).toEqual(first.explicits);
    }
  });

  it('preserves T2 corrupted implicits under Catalyst scaling, renders matching T2 option label, and round-trips multi-line corrupted implicits', () => {
    // 1. Turbulent Catalyst 20% + T2 AddedFireDamageSpellsAndAttacks at roll=100% must stay T2 (not snap to T1)
    const ring = instantiateCatalogUnique('Call of the Brotherhood');
    const fireChoices = getPoe1UniqueCorruptedChoices(ring, 'Ring 1', '', 'en');
    const fireFam = fireChoices.find((f) => f.id === 'corrupted:corrupted:AddedFireDamageSpellsAndAttacks');
    expect(fireFam && fireFam.tiers.length >= 2).toBe(true);
    const fireT2 = fireFam!.tiers[1]!;
    const savedRing = savePoe1UniqueItem(ring, {
      slot: 'Ring 1',
      catalyst: 'Turbulent',
      catalystQuality: 20,
      corrupted: true,
      corruptedImplicits: [
        {
          familyId: fireFam!.id,
          tierId: fireT2.id,
          group: fireFam!.group,
          template: fireT2.template,
          tags: fireFam!.modTags,
          roll: 100,
          ilvl: fireT2.ilvl,
        },
      ],
    });
    const reExtracted = extractPoe1UniqueRolls(savedRing, 'Ring 1');
    expect(reExtracted.corruptedImplicits).toHaveLength(1);
    expect(reExtracted.corruptedImplicits[0]!.tierId).toBe(fireT2.id);
    const savedRingAgain = savePoe1UniqueItem(savedRing, { slot: 'Ring 1' });
    expect(savedRingAgain.implicits).toEqual(savedRing.implicits);

    // Adjacent dropdowns must show matching T2 numbers in both family select and tier select
    store.locale = 'en';
    const ringHtml = renderToStaticMarkup(
      createElement(Poe1UniqueWorkbenchPanel, { item: savedRing, slot: 'Ring 1' }),
    );
    expect(ringHtml).toContain('data-testid="poe1-unique-corrupt-tier-0"');
    expect(ringHtml).toContain(fireT2.template);

    // 2. Multi-line corrupted implicit (e.g. IncreasedDexterityStrengthCorrupted on Amulet) round-trips as 1 entry
    const amulet = instantiateCatalogUnique('Astramentis');
    const amuletChoices = getPoe1UniqueCorruptedChoices(amulet, 'Amulet', '', 'en');
    const multiFam = amuletChoices.find((f) => f.tiers[0]?.template.includes('\n'));
    expect(multiFam).toBeDefined();
    const multiTier = multiFam!.tiers[0]!;
    const savedMulti = savePoe1UniqueItem(amulet, {
      slot: 'Amulet',
      corrupted: true,
      corruptedImplicits: [
        {
          familyId: multiFam!.id,
          tierId: multiTier.id,
          group: multiFam!.group,
          template: multiTier.template,
          tags: multiFam!.modTags,
          roll: 50,
          ilvl: multiTier.ilvl,
        },
      ],
    });
    expect(savedMulti.implicits.length).toBeGreaterThanOrEqual(2);
    const reMulti = extractPoe1UniqueRolls(savedMulti, 'Amulet');
    expect(reMulti.corruptedImplicits).toHaveLength(1);
    expect(reMulti.corruptedImplicits[0]!.familyId).toBe(multiFam!.id);
  });
});

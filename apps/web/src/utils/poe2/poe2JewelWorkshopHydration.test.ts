import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseTimelessJewel, solvePoe2TimelessSocket } from '@webpob/calc';
import { getWeaponSlotsForSet, stripItemModTags, type Build, type Item, type Locale } from '@webpob/core';
import { createEmptyBuild, findShortestPathToNode, hydrateCompactTree, registerGemsData, registerTreeData } from '@webpob/data';
import { buildToPobXml, encodeBuildToPobCode, importBuildFromCode, parseItemText, xmlToBuild } from '@webpob/codec';
import { localizeStatLine, localizeText, POE2_TIMELESS_DESECRATED_OVERRIDES, POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS, toSimplifiedZh } from '@webpob/i18n';
import { Poe2JewelWorkshopModal } from '../../components/poe2/Poe2JewelWorkshopModal';
import { allocateAndSocketJewelInBuild, resolveReusableSocketJewelId } from '../itemBuildTransition';
import { listDiscoverableJewelSockets } from '../jewelSocketDiscovery';
import { clearJewelWorkshopSession, getPoe2WorkshopSessionDraft, savePoe2WorkshopSessionDraft } from '../jewelWorkshopSession';
import {
  buildPoe2WorkshopItem, buildTimeLostExplicitLines, buildTimeLostItem, countEquippedPoe2AffinityTagItems, defaultWorkshopParameters,
  doesPoe2WorkshopEditPreserveSourceInStash, mergePoe2WorkshopItemWithSource, parsePoe2WorkshopJewelItem,
  POE2_DARKNESS_MODS, POE2_HEART_PREFIXES, POE2_HEART_SUFFIXES,
  POE2_TIME_LOST_MOD_CATALOG, POE2_WORKSHOP_JEWEL_BASE_NAMES, POE2_WORKSHOP_JEWEL_NAMES,
  rings, workshopGems, workshopKeystones, workshopNotables, type WorkshopParameters,
} from './poe2JewelWorkshopHydration';

const read = (file: string) => JSON.parse(readFileSync(new URL('../../../public/data/' + file, import.meta.url), 'utf8'));
const tree = hydrateCompactTree(read('poe2-tree-1_0.json'));
registerTreeData(tree);
registerGemsData('poe2', read('poe2-gems.json'));
const defaults = defaultWorkshopParameters(tree);
const keystone = workshopKeystones(tree).find(node => node.name.en === 'Chaos Inoculation')!;
const notables = ['Pure Power', 'Heavy Frost', 'Heart of Ice'].map((name, index) =>
  workshopNotables(tree).find(node => node.name.en === name) ?? workshopNotables(tree)[index]!);
const gem = workshopGems().find(entry => entry.name.en === 'Spark')!;
const roll = (id: string, value: string) => ({ mod: POE2_TIME_LOST_MOD_CATALOG.find(entry => entry.id === id)!, value });
type Parameters = Partial<WorkshopParameters> & Pick<WorkshopParameters, 'kind'>;
const cases: Parameters[] = [
  { kind: 'Against the Darkness', bonus1: POE2_DARKNESS_MODS[8]!, bonus2: POE2_DARKNESS_MODS[21]! },
  { kind: 'Controlled Metamorphosis', ring: 'Medium-Large', resists: [-17] },
  { kind: 'Heroic Tragedy', seed: 7999, conqueror: 'Medved' },
  { kind: 'Undying Hate', seed: 30977, conqueror: 'Ulaman', desecratedOverrides: ['Kingslayer', 'Ephemeral Contact'] },
  { kind: 'From Nothing', keystone: keystone.id },
  { kind: 'Time-Lost', base: 'Sapphire', radius: 'Large', rolls: [
    roll('JewelRadiusEnergyShieldDelay', '7'), roll('JewelRadiusNotableEffectNew', '23'),
    roll('AbyssModRadiusJewelPrefixRegeneratePercentLifePerSecond', '0.14'),
  ] },
  { kind: 'The Adorned', adornedMode: 'cultivated', adornedEffect: 27 },
  { kind: 'Prism of Belief', gemId: gem.id, level: 2 },
  { kind: 'Grand Spectrum', base: 'Emerald' },
  { kind: 'Voices', voicesCount: 3 },
  { kind: 'Megalomaniac', notableCount: 3, notableIds: notables.map(node => node.id) },
  { kind: 'Flesh Crucible', keystone: keystone.id, downside: 'Movement Speed', price: 19 },
  { kind: 'Heart of the Well', heart: [POE2_HEART_PREFIXES[3]!, POE2_HEART_PREFIXES[5]!, POE2_HEART_SUFFIXES[7]!, POE2_HEART_SUFFIXES[12]!] },
  { kind: 'Split Personality', splitClass: 'Shadow' },
  { kind: "Pale Sovereign's Demand", lesserAffinity: 'Lesser Molten Affinity', moderateAffinity: 'Moderate Monument Affinity', greaterAffinity: 'Greater Molten Affinity' },
];
const craft = (params: Parameters) => buildPoe2WorkshopItem(tree, { ...defaults, ...params });
const parse = (item: Item | null) => parsePoe2WorkshopJewelItem(item, tree);
const rawOnly = (rawText: string): Item => ({
  id: 'paste', name: '', baseName: '', rarity: 'UNIQUE', slotType: 'Any', quality: 0, implicits: [], explicits: [], rawText,
});

describe('Pale Sovereign’s Demand affinities', () => {
  const kind = "Pale Sovereign's Demand";
  const moltenAndMonument = {
    kind, lesserAffinity: 'Lesser Molten Affinity', moderateAffinity: 'Moderate Monument Affinity', greaterAffinity: 'Greater Molten Affinity',
  } as const;

  it('builds the catalog defaults and uses them when imported grants are missing', () => {
    const item = craft({ kind });
    expect(item).toMatchObject({ name: kind, nameZh: '苍白王谕', nameZhTw: '蒼白君主的號令',
      baseName: 'Diamond', baseNameZh: '宝钻', baseNameZhTw: '寶鑽', rarity: 'UNIQUE',
      explicits: ['Limited to: 1', 'Grants Lesser Agility Affinity', 'Grants Moderate Marksman Affinity'] });
    expect(item.rawText).toContain('Limited to: 1\nImplicits: 0\n');
    const expected = { kind, lesserAffinity: 'Lesser Agility Affinity', moderateAffinity: 'Moderate Marksman Affinity', greaterAffinity: '' };
    expect(parse(parseItemText(item.rawText!, item.id, 'poe2'))).toEqual(expected);
    expect(parse({ ...item, rawText: undefined, explicits: ['Grants Greater Molten Affinity'] }))
      .toEqual({ ...expected, greaterAffinity: 'Greater Molten Affinity' });
  });

  it.each([
    [kind, 'Grants Lesser Molten Affinity', 'Grants Moderate Monument Affinity', 'Grants Greater Molten Affinity'],
    ['苍白王谕', '赋予低阶熔火亲和', '赋予中阶丰碑亲和', '赋予高阶熔火亲和'],
    ['蒼白君主的號令', '賦予低階熔火親和', '賦予中階豐碑親和', '賦予高階熔火親和'],
    ['苍白君主的号令', '获得[LesserMoltenAffinity|低阶熔火亲和]', '获得[ModerateMonumentAffinity|中阶丰碑亲和]', '获得[GreaterMoltenAffinity|高阶熔火亲和]'],
  ])('rehydrates two and three grants from %s', (name, lesser, moderate, greater) => {
    for (const greaterAffinity of ['', moltenAndMonument.greaterAffinity]) {
      const lines = [lesser, moderate, ...(greaterAffinity ? [greater] : [])];
      const expected = { ...moltenAndMonument, greaterAffinity };
      const header = ['Rarity: UNIQUE', name, 'Diamond', 'Implicits: 0'];
      expect(parse(rawOnly([...header, ...lines].join('\n')))).toEqual(expected);
      expect(parse({ ...rawOnly(''), name, explicits: lines })).toEqual(expected);
      expect(parse(parseItemText(craft(expected).rawText!, 'round-trip', 'poe2'))).toEqual(expected);
    }
  });

  it.each(["Conqueror's Demand", '蒼白王諭', '苍白君王的苛求', '蒼白君王的苛求'])('accepts legacy identity %s', name => {
    const item = craft(moltenAndMonument);
    expect(parse({ ...item, name: 'Unknown', nameZh: undefined, nameZhTw: name, rawText: undefined })).toEqual(moltenAndMonument);
  });

  it('hydrates active grouped variants and removes outdated selectors when editing them', () => {
    const text = [
      'Rarity: UNIQUE', kind, 'Diamond', 'Selected Variant Group: 1=1', 'Selected Variant Group: 2=65',
      'Selected Variant Group: 3=79', 'Limited to: 1', 'Implicits: 0',
      '{group:1}{variant:13}Grants Lesser Agility Affinity', '{group:1}{variant:1}Grants Lesser Molten Affinity',
      '{group:2}{variant:65}Grants Moderate Monument Affinity', '{group:3}{variant:79}Grants Greater Molten Affinity',
    ].join('\n');
    expect(parse(rawOnly(text))).toEqual(moltenAndMonument);
    const imported = parseItemText(text, 'original', 'poe2')!;
    const edited = craft({ kind });
    const merged = mergePoe2WorkshopItemWithSource(edited, imported, { edited: true, tree });
    expect(merged.rawText).not.toMatch(/Variant Group|Greater Molten/);
    expect(parse(parseItemText(merged.rawText!, 'round-trip', 'poe2'))).toEqual(parse(edited));
  });

  it('counts distinct eligible tags per active equipment slot including a mirrored ring', () => {
    const build = createEmptyBuild('poe2');
    const equippedItem = (id: string, patch: Partial<Item>): Item => ({
      ...rawOnly(''), id, name: id, rarity: 'RARE', ...patch,
    });
    build.items = {
      armour: equippedItem('armour', { modLines: [
        { bucket: 'enchant', line: 'Enchant', modTags: ['fire'] },
        { bucket: 'implicit', line: 'Implicit', modTags: ['attack', 'fire'] },
        { bucket: 'explicit', line: 'Explicit', modTags: ['attack'] },
        { bucket: 'rune', line: 'Rune', modTags: ['lightning'] },
      ] }),
      ring: equippedItem('ring', { implicits: ['{tags:fire,Life}Implicit'],
        explicits: ['{tags:life}{tags:attack}Explicit', '{rune}{tags:lightning}Rune'] }),
      mirror: equippedItem('mirror', { name: "Kalandra's Touch", rarity: 'UNIQUE' }),
      first: equippedItem('first', { explicits: ['{tags:fire}Explicit'] }),
      second: equippedItem('second', { explicits: ['{tags:cold}Explicit'] }),
      secondOffhand: equippedItem('secondOffhand', { explicits: ['{tags:cold}Explicit'] }),
      utility: equippedItem('utility', { explicits: ['{tags:chaos}Explicit'] }),
      structured: equippedItem('structured', { modLines: [{ bucket: 'rune', line: 'Explicit', modTags: ['chaos'] }], explicits: ['{tags:chaos}Explicit'] }),
    };
    const first = getWeaponSlotsForSet(1);
    const second = getWeaponSlotsForSet(2);
    build.equipped = { 'Body Armour': 'armour', 'Ring 1': 'ring', 'Ring 2': 'mirror',
      [first.main]: 'first', [second.main]: 'second', [second.off]: 'secondOffhand',
      'Flask 1': 'utility', 'Charm 1': 'utility', 'Squire Weapon 1': 'utility', Helmet: 'structured' };
    build.tree.socketedJewels = { 2: 'utility' };
    const legacyBuild = { ...build };
    Reflect.deleteProperty(legacyBuild, 'activeWeaponSet');
    expect(countEquippedPoe2AffinityTagItems(legacyBuild)).toEqual({ fire: 4, attack: 3, life: 2 });
    expect(countEquippedPoe2AffinityTagItems({ ...build, activeWeaponSet: 2 })).toEqual({ fire: 3, attack: 3, life: 2, cold: 2 });
  });
});

describe('PoE 2 workshop item hydration', () => {
  it('covers the complete workshop catalog', () => {
    expect(cases.map(entry => entry.kind).sort()).toEqual(POE2_WORKSHOP_JEWEL_NAMES.map(entry => entry[0]).sort());
  });
  it.each(POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS)('clamps and round-trips $id in every language', grant => {
    const attr = grant.scope === 'attribute';
    const id = attr ? 'desecratedAttrGrantId' : 'desecratedSmallGrantId';
    const value = attr ? 'desecratedAttrGrantValue' : 'desecratedSmallGrantValue';
    const params = { kind: 'Undying Hate', seed: 712, conqueror: 'Tecrod', [id]: grant.id } as const;
    for (const [input, clamped] of [[grant.min - 2, grant.min], [grant.max + 2, grant.max]]) {
      const canonical = grant.en.replace('{0}', String(clamped));
      expect(craft({ ...params, [value]: input }).explicits).toContain(`{desecrated}${canonical}`);
      for (const [template, header] of [
        [grant.en, ['Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Glorifying the defilement of 712 souls in tribute to Tecrod']],
        [grant.zhCn, ['稀有度: 传奇', '不朽之恨', '永恒珠宝', '赞颂以特克罗之名亵渎的 712 个灵魂']],
        [grant.zhTw, ['稀有度: 傳奇', '不朽恨意', '永恆珠寶', '贊頌以特克羅之名褻瀆的 712 個靈魂']],
      ] as const) {
        const raw = [...header, `{desecrated}${template.replace('{0}', String(clamped))}`].join('\n');
        for (const source of [rawOnly(raw), parseItemText(raw, 'source', 'poe2')!]) {
          const hydrated = parse(source)!;
          expect(hydrated).toMatchObject({ ...params, [value]: clamped });
          const edited = craft({ ...hydrated, seed: 713 });
          const merged = mergePoe2WorkshopItemWithSource(edited, source, { edited: true, tree });
          expect(merged.rawText!.split('\n').filter(line => stripItemModTags(line).toLowerCase() === canonical.toLowerCase()))
            .toEqual([`{desecrated}${canonical}`]);
          expect(parse(parseItemText(merged.rawText!, 'round-trip', 'poe2'))).toMatchObject({ ...params, seed: 713, [value]: clamped });
        }
      }
    }
  });

  it('hydrates legacy Chinese grant text and replaces its managed rolls', () => {
    const source = {
      ...craft({ kind: 'Undying Hate', conqueror: 'Tecrod', seed: 712 }),
      explicits: [
        '赞颂以特克罗德之名亵渎的 712 个灵魂',
        '{desecrated}被抑制的属性天赋同时提供 +5 点贡品',
        '{desecrated}被征服的小型天賦技能同時提供 增加 4% 護甲值',
      ],
    };
    const hydrated = parse(source)!;
    expect(hydrated).toMatchObject({ desecratedAttrGrantValue: 5, desecratedSmallGrantValue: 4 });
    const merged = mergePoe2WorkshopItemWithSource(craft({ ...hydrated, desecratedAttrGrantValue: 4, desecratedSmallGrantValue: 2 }), source, { edited: true, tree });
    expect(merged.explicits.filter(line => line.startsWith('{desecrated}'))).toEqual([
      '{desecrated}Conquered Attribute Passive Skills also grant +4 to Tribute',
      '{desecrated}Conquered Small Passive Skills also grant 2% increased Armour',
    ]);
  });

  it('replaces only the editable roll and preserves duplicate, out-of-range, implicit, corrupted, custom and inactive grants', () => {
    const tribute = 'Conquered Attribute Passive Skills also grant +5 to Tribute';
    const strength = 'Conquered Attribute Passive Skills also grant +8 to Strength';
    const implicit = 'Conquered Small Passive Skills also grant 2% increased Armour';
    const armour = 'Conquered Small Passive Skills also grant 4% increased Armour';
    const evasion = 'Conquered Small Passive Skills also grant 4% increased Evasion Rating';
    const custom = 'Conquered Small Passive Skills also grant +15 to maximum Mana';
    const outOfRange = strength.replace('+8', '+99');
    const source = parseItemText([
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Selected Variant: 1',
      'Implicits: 1', implicit,
      'Glorifying the defilement of 712 souls in tribute to Tecrod',
      `{desecrated}${tribute}`, `{desecrated}${tribute}`, `{desecrated}${strength}`,
      `{desecrated}${outOfRange}`, `{desecrated}${armour}`, `{desecrated}{unscalable}${evasion}`, custom,
      `{variant:2}{desecrated}${evasion}`, `{variant:2}${custom}`, 'Corrupted',
    ].join('\n'), 'imported', 'poe2')!;
    const hydrated = parse(source)!;
    expect(hydrated).toMatchObject({ desecratedAttrGrantValue: 5, desecratedSmallGrantValue: 4 });
    const preserve = (params: Parameters) => mergePoe2WorkshopItemWithSource(craft(params), source, {
      edited: true, tree, clearedDesecratedGrantScopes: params.desecratedSmallGrantId === '' ? ['small'] : [],
    });
    const seedOnly = preserve({ ...hydrated, seed: 713 });
    expect(seedOnly.explicits.filter(line => stripItemModTags(line) === tribute)).toHaveLength(2);
    const edited = preserve({ ...hydrated, seed: 713, desecratedAttrGrantValue: 3, desecratedSmallGrantId: '' });
    expect(edited).toMatchObject({ corrupted: true, implicits: [implicit] });
    expect(edited.explicits.filter(line => stripItemModTags(line) === tribute)).toHaveLength(1);
    expect(edited.rawText).toContain(`{desecrated}${tribute.replace('+5', '+3')}`);
    expect(edited.rawText).toContain(`{desecrated}${strength}`);
    expect(edited.rawText).toContain(`{desecrated}${outOfRange}`);
    expect(edited.rawText).toContain(`{variant:2}{desecrated}${evasion}`);
    expect(edited.rawText).toContain(`{variant:2}${custom}`);
    expect(edited.rawText).toContain(custom);
    expect(edited.rawText).not.toContain(armour);
    const roundTrip = parseItemText(edited.rawText!, 'round-trip', 'poe2')!;
    expect(roundTrip.modLines).toContainEqual(expect.objectContaining({ line: evasion, desecrated: true, unscalable: true }));
    expect(roundTrip.explicits.filter(line => stripItemModTags(line) === evasion)).toHaveLength(1);
  });

  it.each(['{variant:1}', '{variant:1,2}'])('preserves %s and other selectable rows across editing, clearing and repeated saves', selector => {
    const armour = 'Conquered Small Passive Skills also grant 4% increased Armour';
    const inactive = ['{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence', '{variant:2}12% increased Damage'];
    const raw = [
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Selected Variant: 1', 'Implicits: 0',
      'Glorifying the defilement of 100 souls in tribute to Amanamu', 'Passives in radius are Conquered by the Abyssals',
      selector + armour, ...inactive,
    ].join('\n');
    const source = parseItemText(raw, 'imported', 'poe2')!;
    const save = (item: Item, changes: Partial<Parameters>, clear = false) =>
      mergePoe2WorkshopItemWithSource(craft({ ...parse(item)!, ...changes }), item, {
        edited: true, tree, clearedDesecratedGrantScopes: clear ? ['small'] : [],
      });
    const expectVariants = (item: Item, seed: number, variant1Armour: string | undefined, variant2Armour: boolean) => {
      expect(item.rawText).toContain('Selected Variant: 1');
      for (const line of inactive) expect(item.rawText).toContain(line);
      expect(item.explicits.join('\n')).not.toMatch(/\+13 to Intelligence|12% increased Damage/);
      expect(item.modLines?.map(mod => mod.line).join('\n')).not.toMatch(/\+13 to Intelligence|12% increased Damage/);
      const v1 = parseItemText(item.rawText!, 'v1', 'poe2')!;
      const v2 = parseItemText(item.rawText!, 'v2', 'poe2', { variant: 2 })!;
      expect(parse(v1)?.seed).toBe(seed);
      expect(parse(v2)?.seed).toBe(seed);
      expect(v1.explicits.join('\n')).not.toMatch(/\+13 to Intelligence|12% increased Damage/);
      expect(v1.explicits.filter(line => line.includes('increased Armour')).map(stripItemModTags)).toEqual(variant1Armour ? [variant1Armour] : []);
      expect(v2.explicits).toEqual(expect.arrayContaining(inactive.map(stripItemModTags)));
      expect(v2.explicits.filter(line => line.includes('increased Armour')).map(stripItemModTags)).toEqual(variant2Armour ? [armour] : []);
    };

    const shared = selector === '{variant:1,2}';
    const seedOnly = save(source, { seed: 101 });
    expect(seedOnly.rawText).toContain(selector + armour);
    expectVariants(seedOnly, 101, armour, shared);
    const saveAgain = save(seedOnly, { seed: 102 });
    expect(saveAgain.rawText).toContain(selector + armour);
    expectVariants(saveAgain, 102, armour, shared);

    const editedArmour = armour.replace('4%', '3%');
    const edited = save(source, { seed: 101, desecratedSmallGrantValue: 3 });
    expect(edited.rawText).toContain('{variant:1}{desecrated}' + editedArmour);
    expectVariants(edited, 101, editedArmour, shared);
    const cleared = save(source, { seed: 101, desecratedSmallGrantId: '' }, true);
    expectVariants(cleared, 101, undefined, shared);
  });

  it.each([false, true])('keeps the unselected group variant when editing or clearing Armour (clear=%s)', clear => {
    const armour = 'Conquered Small Passive Skills also grant 4% increased Armour';
    const source = parseItemText([
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Version: Current', 'Selected Version: 1',
      'Variant: One', 'Variant: Two', 'Selected Variant Group: 1=1', 'Implicits: 0',
      'Glorifying the defilement of 100 souls in tribute to Amanamu', 'Passives in radius are Conquered by the Abyssals',
      '{group:1}{variant:1,2}' + armour,
    ].join('\n'), 'imported', 'poe2')!;
    const hydrated = parse(source)!;
    expect(hydrated.desecratedSmallGrantValue).toBe(4);
    const built = craft({ ...hydrated, seed: 101, desecratedSmallGrantValue: 3,
      desecratedSmallGrantId: clear ? '' : hydrated.desecratedSmallGrantId });
    const merged = mergePoe2WorkshopItemWithSource(built, source, {
      edited: true, tree, clearedDesecratedGrantScopes: clear ? ['small'] : [],
    });
    const variant1 = parseItemText(merged.rawText!, 'v1', 'poe2')!;
    const variant2 = parseItemText(merged.rawText!.replace('Selected Variant Group: 1=1', 'Selected Variant Group: 1=2'), 'v2', 'poe2')!;
    expect(parse(variant1)?.seed).toBe(101);
    expect(variant1.explicits.filter(line => line.includes('increased Armour')).map(stripItemModTags))
      .toEqual(clear ? [] : [armour.replace('4%', '3%')]);
    expect(variant2.explicits.filter(line => line.includes('increased Armour')).map(stripItemModTags)).toEqual([armour]);
  });

  it.each([
    { clear: false, inactive: '' },
    { clear: true, inactive: '' },
    { clear: false, inactive: '{variant:2}12% increased Damage' },
    { clear: true, inactive: '{variant:2}12% increased Damage' },
    { clear: false, inactive: '{variant:1,2}12% increased Damage' },
    { clear: true, inactive: '{variant:1,2}12% increased Damage' },
  ])('preserves the untouched repeated roll (clear=$clear, extra row="$inactive")', ({ clear, inactive }) => {
    const armour = 'Conquered Small Passive Skills also grant 4% increased Armour';
    const raw = [
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Selected Variant: 1',
      'Has Alt Variant: true', 'Selected Alt Variant: 1', 'Allow Duplicate Variants: true', 'Implicits: 0',
      'Glorifying the defilement of 100 souls in tribute to Amanamu', 'Passives in radius are Conquered by the Abyssals',
      '{variant:1}' + armour, ...(inactive ? [inactive] : []),
    ].join('\n');
    const source = parseItemText(raw, 'imported', 'poe2')!;
    const hydrated = parse(source)!;
    expect(hydrated.desecratedSmallGrantValue).toBe(4);
    const built = craft({ ...hydrated, desecratedSmallGrantValue: 3,
      desecratedSmallGrantId: clear ? '' : hydrated.desecratedSmallGrantId });
    const merged = mergePoe2WorkshopItemWithSource(built, source, {
      edited: true, tree, clearedDesecratedGrantScopes: clear ? ['small'] : [],
    });
    const armourRolls = (lines: string[]) => lines.filter(line => line.includes('increased Armour')).map(stripItemModTags);
    expect(armourRolls(source.explicits)).toEqual([armour, armour]);
    const expected = clear ? [armour] : [armour.replace('4%', '3%'), armour];
    expect(armourRolls(merged.explicits)).toEqual(expected);
    expect(armourRolls(merged.modLines!.map(mod => mod.line))).toEqual(expected);
    expect(armourRolls(parseItemText(merged.rawText!, 'rt', 'poe2')!.explicits)).toEqual(expected);
    const build = createEmptyBuild('poe2');
    build.tree.treeVersion = '1_0';
    build.items.saved = { ...merged, id: 'saved' };
    const shared = Object.values(importBuildFromCode(encodeBuildToPobCode(build)).build.items)[0]!;
    expect(armourRolls(shared.explicits)).toEqual(expected);
    if (inactive) {
      expect(doesPoe2WorkshopEditPreserveSourceInStash(merged, built)).toBe(true);
      expect(source.rawText).toBe(raw);
      expect(merged.rawText).not.toContain('Allow Duplicate Variants');
      expect(merged.rawText).not.toContain('{variant:2}');
    } else {
      expect(doesPoe2WorkshopEditPreserveSourceInStash(merged, built)).toBe(false);
      expect(merged.id).toBe(source.id);
    }
  });

  it.each(['Implicit: 2', 'Implicit：2'])('keeps the correct implicit section when the import has %s', header => {
    const raw = [
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Selected Variant: 1', header,
      '{variant:1}{crafted}+5 to Dexterity', '{variant:2}{fractured}+6 to Dexterity',
      'Glorifying the defilement of 100 souls in tribute to Amanamu', 'Passives in radius are Conquered by the Abyssals',
    ].join('\n');
    const source = parseItemText(raw, 'imported', 'poe2')!;
    const merged = mergePoe2WorkshopItemWithSource(craft({ ...parse(source)!, seed: 101 }), source, { edited: true, tree });
    expect(merged.rawText).toContain('Implicits: 2\n{variant:1}{crafted}+5 to Dexterity\n{variant:2}{fractured}+6 to Dexterity');
    for (const [variant, line, flag] of [[1, '+5 to Dexterity', 'crafted'], [2, '+6 to Dexterity', 'fractured']] as const) {
      const reparsed = parseItemText(merged.rawText!, 'rt', 'poe2', { variant })!;
      expect(reparsed.implicits.map(stripItemModTags)).toEqual([line]);
      expect(reparsed.explicits.filter(explicit => explicit.includes('to Dexterity'))).toEqual([]);
      expect(reparsed.modLines!.filter(mod => mod.line.includes('to Dexterity')))
        .toEqual([expect.objectContaining({ line, bucket: 'implicit', [flag]: true })]);
    }
  });

  it('preserves the implicit count, scoped seed and faction, and trailing item states', () => {
    const raw = [
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Selected Variant: 1', 'Implicits: 2',
      '{variant:1}{crafted}+5 to Dexterity', '{variant:2}{fractured}+6 to Dexterity',
      '{variant:1}Glorifying the defilement of 100 souls in tribute to Amanamu',
      '{variant:1}Passives in radius are Conquered by the Abyssals',
      '{variant:2}Glorifying the defilement of 200 souls in tribute to Kurgal',
      '{variant:2}Passives in radius are Conquered by the Abyssals',
      'Corrupted', 'Note: selectable',
    ].join('\n');
    const source = parseItemText(raw, 'scoped', 'poe2')!;
    const merged = mergePoe2WorkshopItemWithSource(craft({ ...parse(source)!, seed: 101 }), source, { edited: true, tree });
    expect(merged.rawText).toContain('Implicits: 2\n{variant:1}{crafted}+5 to Dexterity\n{variant:2}{fractured}+6 to Dexterity');
    expect(merged.rawText).toContain('{variant:1}Glorifying the defilement of 101 souls in tribute to Amanamu');
    expect(merged.rawText).toContain('{variant:1}Passives in radius are Conquered by the Abyssals');
    expect(merged.rawText).toContain('Corrupted\nNote: selectable');
    expect(merged.implicits.map(stripItemModTags)).toEqual(['+5 to Dexterity']);
    const variant2 = parseItemText(merged.rawText!, 'scoped-alternate', 'poe2', { variant: 2 })!;
    expect(variant2.implicits.map(stripItemModTags)).toEqual(['+6 to Dexterity']);
    expect(parse(variant2)).toMatchObject({ seed: 200, conqueror: 'Kurgal' });
  });

  it.each([
    '{desecrated}Conquered Small Passive Skills also grant 4% increased Armour',
    '{desecrated}被征服的小型天賦技能同時提供 增加 4% 護甲值',
  ])('drops incompatible grants from a saved Heroic Tragedy', grant => {
    const source = parseItemText([
      'Rarity: UNIQUE', 'Heroic Tragedy', 'Timeless Jewel', 'Implicits: 0',
      'Remembrancing 101 songworthy deeds by the line of Medved', 'Passives in radius are Conquered by the Kalguur',
      grant,
    ].join('\n'), 'imported', 'poe2')!;
    for (const edited of [false, true]) {
      const seed = edited ? 102 : 101;
      const merged = mergePoe2WorkshopItemWithSource(craft({ ...parse(source)!, seed }), source, { edited, tree });
      for (const lines of [merged.explicits.join('\n'), merged.modLines?.map(mod => mod.line).join('\n'), merged.rawText]) {
        expect(lines).toContain(`Remembrancing ${seed} songworthy deeds by the line of Medved`);
        expect(lines).not.toMatch(/4% increased Armour|Conquered Small Passive Skills|護甲值/);
      }
    }
  });

  it.each([false, true])('drops incompatible inactive Heroic Tragedy grants on save (edited=%s)', edited => {
    const source = parseItemText([
      'Rarity: UNIQUE', 'Heroic Tragedy', 'Timeless Jewel', 'Selected Variant: 1', 'Implicits: 0',
      'Remembrancing 101 songworthy deeds by the line of Medved', 'Passives in radius are Conquered by the Kalguur',
      '{variant:2}{desecrated}Conquered Small Passive Skills also grant 4% increased Armour',
    ].join('\n'), 'imported', 'poe2')!;
    const seed = edited ? 102 : 101;
    const merged = mergePoe2WorkshopItemWithSource(craft({ ...parse(source)!, seed }), source, { edited, tree });
    expect(merged.rawText).toContain(`Remembrancing ${seed} songworthy deeds by the line of Medved`);
    const variant2 = parseItemText(merged.rawText!, 'v2', 'poe2', { variant: 2 })!;
    for (const lines of [merged.explicits.join('\n'), merged.modLines!.map(mod => mod.line).join('\n'), merged.rawText!,
      variant2.explicits.join('\n'), variant2.modLines!.map(mod => mod.line).join('\n')]) {
      expect(lines).not.toMatch(/4% increased Armour|Conquered Small Passive Skills/);
    }
  });

  it.each([
    ['Heroic Tragedy', 'Medved', '纪念 712 件梅德韦德世系值得传唱的事迹'],
    ['Heroic Tragedy', 'Medved', '纪念 712 件梅德维德世系值得传唱的事迹'],
    ['Undying Hate', 'Tecrod', '赞颂以特克罗德之名亵渎的 712 个灵魂'],
    ['Undying Hate', 'Tecrod', '赞颂以特克罗之名亵渎的 712 个灵魂'],
  ] as const)('hydrates %s %s from %s', (kind, conqueror, seedLine) => {
    expect(parse(rawOnly(`${kind}\n${seedLine}`))).toMatchObject({ kind, conqueror, seed: 712 });
  });
  it.each(cases)('round-trips $kind from structured, clipboard and PoB data', params => {
    const item = craft(params);
    expect(parse(item)).toEqual(params);
    expect(parse(rawOnly(item.rawText!))).toEqual(params);
    expect(parse(parseItemText(item.rawText!, 'imported', 'poe2'))).toEqual(params);
    expect(parse({ ...item, rawText: undefined, implicits: item.explicits, explicits: [] })).toEqual(params);
  });
  it.each(['zh-CN', 'zh-TW'] as const)('recognizes localized pasted names and stats in %s', locale => {
    const tw = locale === 'zh-TW';
    for (const params of cases) {
      const item = craft(params);
      const localized = item.explicits.map(line => {
        if (line === keystone.name.en) return localizeText(keystone.name, locale);
        const notable = notables.find(node => line === 'Allocates ' + node.name.en);
        if (notable) return '配置 [Passive|' + localizeText(notable.name, locale) + ']';
        if (line.includes('Radius of Chaos Inoculation')) return localizeText(keystone.name, locale)
          + (tw ? '範圍內的天賦無需連結天賦樹即可配置' : '范围内的天赋无需连接天赋树即可配置');
        if (line.includes('Level of all Spark')) return '所有【' + localizeText(gem.name, locale) + (tw ? '】技能等級 +2' : '】技能等级 +2');
        return localizeStatLine(line.replace('{desecrated}', ''), locale, 'poe2');
      });
      const label = tw ? item.nameZhTw! : item.nameZh!;
      const base = tw ? item.baseNameZhTw! : item.baseNameZh!;
      const paste = rawOnly([label, base, '--------', ...localized].join('\n'));
      expect.soft(parse(paste), paste.rawText).toEqual(params);
      expect.soft(parse({ ...paste, rawText: '', baseName: base, [tw ? 'nameZhTw' : 'nameZh']: label, explicits: localized }), label).toEqual(params);
    }
  });
  it('restores all Time-Lost templates and decimal rolls in each language', () => {
    for (const mod of POE2_TIME_LOST_MOD_CATALOG) {
      const rolls = [{ mod, value: String(mod.max) }];
      const base = mod.bases[0]!;
      for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
        const explicits = buildTimeLostExplicitLines('Medium', rolls, locale);
        const item = { ...buildTimeLostItem(base, 'Medium', rolls), name: 'Rare Jewel', nameZh: '', nameZhTw: '', rawText: '', explicits };
        expect.soft(parse(item), explicits.join(' ')).toEqual({ kind: 'Time-Lost', base, radius: 'Medium', rolls });
      }
    }
  });
  it('round-trips each selectable Darkness and Heart modifier in Chinese', () => {
    for (const language of ['zh-CN', 'zh-TW'] as const) {
      for (const pool of [POE2_HEART_PREFIXES, POE2_HEART_SUFFIXES, POE2_DARKNESS_MODS]) {
        for (const [index, line] of pool.entries()) {
          const other = pool[(index + 1) % pool.length]!;
          const params: Parameters = pool === POE2_DARKNESS_MODS
            ? { kind: 'Against the Darkness', bonus1: line, bonus2: other }
            : { kind: 'Heart of the Well', heart: pool === POE2_HEART_PREFIXES
              ? [line, other, ...POE2_HEART_SUFFIXES.slice(0, 2)]
              : [...POE2_HEART_PREFIXES.slice(0, 2), line, other] };
          const item = craft(params);
          const explicits = item.explicits.map(mod => localizeStatLine(mod.replace('{desecrated}', ''), language, 'poe2'));
          expect.soft(parse({ ...item, explicits, rawText: '' }), explicits.join(' ')).toEqual(params);
        }
      }
    }
  });
  it('preserves variants, bounds, and non-midpoint imports', () => {
    for (const ring of rings) for (const resist of [-20, -5]) {
      const params: Parameters = { kind: 'Controlled Metamorphosis', ring, resists: [resist] };
      expect(parse(craft(params))).toEqual(params);
    }
    for (const conqueror of ['Vorana', 'Medved', 'Olroth', 'Amanamu', 'Ulaman', 'Kurgal', 'Tecrod', 'Kulemak', 'Zorath']) {
      const heroic = ['Vorana', 'Medved', 'Olroth'].includes(conqueror);
      const params: Parameters = heroic
        ? { kind: 'Heroic Tragedy', conqueror, seed: 100 }
        : { kind: 'Undying Hate', conqueror, seed: 79, desecratedOverrides: ['', ''] };
      expect(parse(craft(params))).toEqual(params);
    }
    for (const [base] of POE2_WORKSHOP_JEWEL_BASE_NAMES) {
      if (base !== 'Diamond') expect(parse(craft({ kind: 'Grand Spectrum', base }))).toEqual({ kind: 'Grand Spectrum', base });
      const params: Parameters = { kind: 'Time-Lost', base, radius: 'Small', rolls: [roll('JewelRadiusSmallNodeEffect', '24')] };
      expect(parse(craft(params))).toEqual(params);
    }
    expect(parse(rawOnly('嗓音\nSelected Variant: 2\n{variant:1}Allocates 2 Sinister Jewel sockets\n{variant:2}Allocates 4 Sinister Jewel sockets')))
      .toEqual({ kind: 'Voices', voicesCount: 4 });
    expect(parse(rawOnly('朝氣之靈\n{range:1}(13-127)% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels')))
      .toEqual({ kind: 'The Adorned', adornedMode: 'uncultivated', adornedEffect: 127 });
    const bonus1 = 'Small Passive Skills in Radius also grant +4% to Chaos Resistance';
    const bonus2 = 'Notable Passive Skills in Radius also grant Gain 4% of Damage as Extra Cold Damage';
    expect(parse(rawOnly(['力抗黑暗', 'Time-Lost Diamond', bonus1, bonus2].join('\n'))))
      .toEqual({ kind: 'Against the Darkness', bonus1, bonus2 });
  });
  it('updates a Timeless seed, conqueror and override while preserving other explicit lines and source provenance', () => {
    const params: Parameters = { kind: 'Undying Hate', seed: 15242, conqueror: 'Amanamu', desecratedOverrides: ['Kingslayer', 'Ephemeral Contact'] };
    const item = craft(params);
    const bonus = '{desecrated}Conquered Notable Passive Skills also grant +8 to Strength';
    const source = parseItemText([item.rawText, bonus, '{crafted}+5 to Dexterity', 'Corrupted'].join('\n'), 'imported', 'poe2')!;
    const before = structuredClone(source);
    const next: Parameters = { ...params, seed: 21734, conqueror: 'Tecrod', desecratedOverrides: ['Ancient Reserve', 'Ancient Reserve'] };
    const merged = mergePoe2WorkshopItemWithSource(craft(next), source, { edited: true, tree });
    expect(merged).toMatchObject({ id: 'imported', corrupted: true });
    expect(merged.rawText).toContain(bonus);
    expect(merged.rawText).toContain('{crafted}+5 to Dexterity');
    expect(merged.rawText).not.toMatch(/15242|Amanamu|Kingslayer|Ephemeral Contact/);
    expect(merged.rawText?.match(/\{desecrated\}One Conquered Notable Passive Skill becomes Ancient Reserve/g)).toHaveLength(1);
    expect(parse(parseItemText(merged.rawText!, 'round-trip', 'poe2'))).toEqual({
      ...next, desecratedOverrides: ['Ancient Reserve', ''],
    });
    expect(merged.modLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ line: '+5 to Dexterity', crafted: true }),
    ]));
    expect(source).toEqual(before);
  });

  it.each([
    'Honouring 15242 souls desecrated in the name of Amanamu',
    'Honouring 15,242 souls desecrated in the name of Amanamu',
    'Glorifying the defilement of 15,242 souls in tribute to Amanamu',
    '赞颂以阿曼娜姆之名亵渎的 15,242 个灵魂',
    '以15,242個玷污的靈魂榮耀阿姆納姆之名',
    '以15,242个玷污的灵魂荣耀阿姆纳姆之名',
  ])('replaces the entire seed line on edit and XML reload (%s)', sourceSeed => {
    const socket = 60735;
    const source = parseItemText([
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Radius: Very Large', 'Implicits: 0',
      sourceSeed, 'Passives in radius are Conquered by the Abyssals',
    ].join('\n'), 'imported', 'poe2')!;
    // Exercise the original spelling in structured data even when clipboard import canonicalizes it.
    source.explicits = [sourceSeed, 'Passives in radius are Conquered by the Abyssals'];
    expect(parse(source)?.seed).toBe(15242);
    const next = craft({
      kind: 'Undying Hate', seed: 20173, conqueror: 'Amanamu', desecratedOverrides: ['Certain Hand', 'Unburdened Shadow'],
    });
    const merged = mergePoe2WorkshopItemWithSource(next, source, { tree, edited: true });
    const seedLine = 'Glorifying the defilement of 20173 souls in tribute to Amanamu';
    for (const lines of [merged.explicits, merged.rawText!.split('\n')]) {
      expect(lines.filter(line => /15,?242|20,?173/.test(line))).toEqual([seedLine]);
    }

    const build = createEmptyBuild('poe2');
    build.tree = { ...build.tree, treeVersion: tree.version, allocatedNodeIds: [socket], socketedJewels: { [socket]: merged.id } };
    build.items[merged.id] = merged;
    const reloaded = xmlToBuild(buildToPobXml(build));
    const dataset = read('poe2-timeless-jewels.json');
    for (const item of [merged, reloaded.items[reloaded.tree.socketedJewels![socket]!]!]) {
      const parsed = parseTimelessJewel(item, 'poe2');
      expect(parsed?.seed).toBe(20173);
      const solved = solvePoe2TimelessSocket({
        jewelType: 'Undying Hate', seed: parsed!.seed, socketNodeId: socket, treeVersion: tree.version, jewel: item, dataset,
      });
      expect(tree.nodes[9472]?.name.en).toBe('Catapult');
      expect(tree.nodes[51213]?.name.en).toBe('Wasting');
      expect(solved?.notables.get(9472)?.nameEn).toBe('Certain Hand');
      expect(solved?.notables.get(51213)?.nameEn).toBe('Unburdened Shadow');
    }
  });

  it('hydrates and saves only the overrides still present in the imported structured modifiers', () => {
    const raw = [
      '物品種類: 珠寶', '稀有度: 傳奇', '不朽恨意', '永恆珠寶', '--------',
      '以20173個玷污的靈魂榮耀阿姆納姆之名', '範圍內的天賦被深淵征服',
      '{desecrated}一個被征服的核心天賦技能變為 無疑之手',
      '{desecrated}一個被征服的核心天賦技能變為 無拘暗影',
    ].join('\n');
    const imported = parseItemText(raw, 'imported', 'poe2')!;
    expect(parse(imported)?.desecratedOverrides).toEqual(['Certain Hand', 'Unburdened Shadow']);
    expect(parse(rawOnly(raw))?.desecratedOverrides).toEqual(['Certain Hand', 'Unburdened Shadow']);
    const source = { ...imported, explicits: imported.explicits.filter(line => !line.includes('Unburdened Shadow')) };
    const hydrated = parse(source);
    expect(hydrated).toMatchObject({ kind: 'Undying Hate', seed: 20173, desecratedOverrides: ['Certain Hand', ''] });
    const merged = mergePoe2WorkshopItemWithSource(craft({
      ...hydrated!, kind: 'Undying Hate', seed: 20174,
    }), source, { tree, edited: true });
    expect(merged.rawText).not.toMatch(/Unburdened Shadow|無拘暗影/);
    expect(merged.modLines?.filter(mod => mod.line.includes('Notable Passive Skill becomes')).map(mod => mod.line))
      .toEqual(['One Conquered Notable Passive Skill becomes Certain Hand']);

    const dataset = read('poe2-timeless-jewels.json');
    for (const [jewel, seed] of [[source, 20173], [merged, 20174]] as const) {
      const solved = solvePoe2TimelessSocket({
        jewelType: 'Undying Hate', seed, socketNodeId: 60735, treeVersion: tree.version, jewel, dataset,
      });
      expect(parse(jewel)?.desecratedOverrides).toEqual(['Certain Hand', '']);
      expect(solved?.desecratedOverrides.map(({ override }) => override.dn)).toEqual(['Certain Hand']);
    }
  });

  it('uses the structured seed and preserves inactive overrides alongside edits to stale raw text', () => {
    const source = craft({ kind: 'Undying Hate', seed: 15242, conqueror: 'Amanamu', desecratedOverrides: ['Kingslayer', ''] });
    const item = {
      ...source, rawText: `${source.rawText}\n+17 to maximum Life`,
      selectedVariant: 1, variantAlts: [2],
      implicits: ['{variant:2}Glorifying the defilement of 20173 souls in tribute to Amanamu\r\n'
        + '{variant:3}One Conquered Notable Passive Skill becomes Unburdened Shadow'],
      explicits: [],
    };
    expect(parse({ ...item, name: '', baseName: '' })).toMatchObject({ seed: 20173, desecratedOverrides: ['', ''] });
    expect(parse({ ...item, implicits: ['+13 to Intelligence'] })).toBeNull();
    const edited = craft({ kind: 'Undying Hate', seed: 20174, conqueror: 'Amanamu' });
    const merged = mergePoe2WorkshopItemWithSource(edited, item, { tree, edited: true });
    expect(merged.explicits).toEqual(edited.explicits);
    expect(merged.rawText).not.toMatch(/15242|20173|Kingslayer|17 to maximum Life/);
    expect(merged.rawText).toContain('{variant:3}One Conquered Notable Passive Skill becomes Unburdened Shadow');
    expect(merged.rawText).toContain('{variant:2}Glorifying the defilement of 20174 souls in tribute to Amanamu');
  });

  it.each([false, true])('replaces an imported implicit Timeless override and keeps other modifiers (extra implicit = %s)', extraImplicit => {
    const certainHand = '{desecrated}One Conquered Notable Passive Skill becomes Certain Hand';
    const unburdenedShadow = '{desecrated}One Conquered Notable Passive Skill becomes Unburdened Shadow';
    const fireResistance = '{unscalable}{tags:resistance}+8% to Fire Resistance';
    const grant = '{desecrated}Conquered Attribute Passive Skills also grant +2 to Tribute';
    const seed = extraImplicit
      ? 'Subjugating 20173 souls in the thrall of Amanamu'
      : 'Glorifying the defilement of 20173 souls in tribute to Amanamu';
    const source = parseItemText([
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Limited to: 1 Historic', 'Radius: Very Large',
      `Implicits: ${extraImplicit ? 2 : 1}`, certainHand, ...(extraImplicit ? [fireResistance] : []),
      seed, 'Passives in radius are Conquered by the Abyssals', grant, '{crafted}+5 to Dexterity', 'Corrupted',
    ].join('\n'), 'imported', 'poe2')!;
    expect(source.implicits.map(stripItemModTags)).toContain(stripItemModTags(certainHand));
    expect(source.modLines).toContainEqual(expect.objectContaining({
      bucket: 'implicit', line: stripItemModTags(certainHand), desecrated: true,
    }));
    expect(parse(source)?.desecratedOverrides).toEqual(['Certain Hand', '']);
    const before = structuredClone(source);
    const params: Parameters = { kind: 'Undying Hate', seed: 20174, conqueror: 'Amanamu' };
    for (const desecratedOverrides of [['Certain Hand', 'Unburdened Shadow'], ['', '']] as [string, string][]) {
      const expected = desecratedOverrides[0] ? [certainHand, unburdenedShadow] : [];
      const merged = mergePoe2WorkshopItemWithSource(craft({ ...params, desecratedOverrides }), source, { tree, edited: true });
      expect(merged.implicits).toEqual(source.implicits.filter(line => stripItemModTags(line) !== stripItemModTags(certainHand)));
      expect(merged.explicits.filter(line => line.includes('Notable Passive Skill becomes'))).toEqual(expected);
      const moved = merged.modLines!.filter(mod => mod.line.includes('Notable Passive Skill becomes'));
      expect(moved).toEqual(expected.map(line => ({ bucket: 'explicit', line: line.replace('{desecrated}', ''), desecrated: true })));
      expect(merged.modLines).toEqual(expect.arrayContaining(source.modLines!.filter(mod =>
        /Fire Resistance|also grant|Dexterity/.test(mod.line))));
      expect(merged.rawText?.split('\n').filter(line => line.includes('Notable Passive Skill becomes'))).toEqual(expected);
      expect(merged.rawText).toContain(`Implicits: ${Number(extraImplicit)}\n`);
      expect(merged.rawText).toContain(grant);
      expect(merged.rawText).toContain('{crafted}+5 to Dexterity');
      expect(merged.rawText).not.toContain(seed);
      const roundTrip = parseItemText(merged.rawText!, 'round-trip', 'poe2')!;
      expect(roundTrip.corrupted).toBe(true);
      expect(roundTrip.implicits).toEqual(merged.implicits);
      expect(parse(roundTrip)).toEqual({
        ...params, desecratedOverrides,
        desecratedAttrGrantId: 'HistoricAbyssJewelAttributesGrantExtraTribute', desecratedAttrGrantValue: 2,
      });
    }
    expect(source).toEqual(before);
  });
  it.each([false, true])('hydrates and replaces official Traditional Chinese text (simplified = %s)', simplified => {
    const params: Parameters = {
      kind: 'Undying Hate', seed: 20173, conqueror: 'Amanamu', desecratedOverrides: ['Certain Hand', 'Unburdened Shadow'],
    };
    const seed = 'Glorifying the defilement of 20173 souls in tribute to Amanamu';
    const modifiers = [
      '{desecrated}一個被征服的核心天賦技能變為 無疑之手',
      '{desecrated}一個被征服的核心天賦技能變為 無拘暗影',
      localizeStatLine(seed, 'zh-TW', 'poe2'),
      '範圍內的天賦被深淵征服',
    ];
    const raw = [
      '物品種類: 珠寶', '稀有度: 傳奇', '不朽恨意', '永恆珠寶', '--------', '僅限: 1 歷史', '--------', 'Implicits: 1',
      ...modifiers.map(line => simplified ? toSimplifiedZh(line) : line),
    ].join('\n');
    const source = parseItemText(raw, 'imported', 'poe2')!;
    expect(parse(source)).toEqual(params);
    expect(parse({ ...source, rawText: undefined })).toEqual(params);
    const next = { ...params, seed: 20174 };
    const merged = mergePoe2WorkshopItemWithSource(craft(next), source, { tree, edited: true });
    expect(merged.implicits).toEqual([]);
    expect(merged.explicits).toEqual(craft(next).explicits);
    expect(merged.rawText?.match(/Limited to: 1 Historic/g)).toHaveLength(1);
    expect(merged.rawText).not.toMatch(/20173|无疑之手|无拘暗影|無疑之手|無拘暗影/);
    expect(parse(parseItemText(merged.rawText!, 'round-trip', 'poe2'))).toEqual(next);
  });
  it('hydrates all simplified Traditional Chinese override names from structured lines', () => {
    const item = craft({ kind: 'Undying Hate', seed: 20173, conqueror: 'Amanamu' });
    for (const { en, zhTw } of POE2_TIMELESS_DESECRATED_OVERRIDES) {
      const alias = toSimplifiedZh(`一個被征服的核心天賦技能變為 ${zhTw}`);
      const source = { ...item, rawText: undefined, implicits: [`{desecrated}${alias}`] };
      expect(parse(source)?.desecratedOverrides, alias).toEqual([en, '']);
      expect(mergePoe2WorkshopItemWithSource(item, source, { tree, edited: true }).implicits).toEqual([]);
    }
  });
  it('promotes Magic Time-Lost jewels only above two affixes and retains non-explicit provenance', () => {
    const rolls = [roll('JewelRadiusAreaofEffect', '3')];
    const source: Item = {
      ...buildTimeLostItem('Ruby', 'Small', rolls), rarity: 'MAGIC', doubleCorrupted: true, sanctified: true,
      implicits: ['+5 to Strength', '+8 to Dexterity'],
      modLines: [{ bucket: 'enchant', line: '+5 to Strength' }, { bucket: 'rune', line: '+8 to Dexterity' }],
    };
    const merge = (extra: typeof rolls) => mergePoe2WorkshopItemWithSource(
      buildTimeLostItem('Ruby', 'Large', [...rolls, ...extra]), source, { tree, edited: true });
    expect(merge([]).rarity).toBe('MAGIC');
    const upgraded = merge([roll('JewelRadiusSmallNodeEffect', '20')]);
    expect(upgraded.rarity).toBe('RARE');
    expect(upgraded.modLines?.slice(0, 2)).toEqual(source.modLines);
    expect(upgraded.rawText).toContain('Sanctified\nTwice Corrupted');
    expect(source.rarity).toBe('MAGIC');
  });
  it('rejects unsupported or incomplete configurations', () => {
    expect(parse(null)).toBeNull();
    expect(parsePoe2WorkshopJewelItem(undefined, tree)).toBeNull();
    for (const raw of ['Diamond', 'Voices\nAllocates 5 Sinister Jewel sockets', 'From Nothing', 'Undying Hate\nGlorifying the defilement of 78 souls in tribute to Ulaman',
      'Megalomaniac\nAllocates Pure Power', 'Time-Lost Ruby\nUpgrades Radius to Medium', 'The Adorned\n130% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels']) {
      expect(parse(rawOnly(raw))).toBeNull();
    }
  });
});

function starter() {
  const build = createEmptyBuild('poe2');
  build.tree.treeVersion = tree.version;
  build.classId = 'Sorceress';
  build.level = 1;
  build.tree.allocatedNodeIds = [];
  return build;
}

// Exercise actual modal handlers without a browser or a real calculation worker.
const hooks = vi.hoisted(() => ({
  cursor: 0, slots: [] as unknown[], effects: [] as Array<{ run: () => void; deps: unknown[] }>,
}));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState(initial: unknown) {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[i], (next: unknown) => {
      hooks.slots[i] = typeof next === 'function' ? next(hooks.slots[i]) : next;
    }];
  },
  useMemo: (factory: () => unknown) => factory(),
  useRef: (current: unknown) => ({ current }),
  useEffect: (run: () => void, deps: unknown[]) => hooks.effects.push({ run, deps }),
}));
let build: Build;
let locale: Locale;
let previewBuild: Build;
vi.mock('../../store/useWebPobStore', () => ({
  useWebPobStore: () => ({ build, locale, transformBuild: (update: (value: Build) => Build) => { build = update(build); } }),
}));
vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBatchInWorker: async (batch: Array<{ key: string; build: Build }>) => {
    previewBuild = batch.find(entry => entry.key === 'after')!.build;
    const output = { offence: { totalDps: 1 }, defence: { effectiveHitPool: 1 } };
    return { before: output, after: output };
  },
}));
vi.mock('@webpob/data', async original => ({
  ...await original<typeof import('@webpob/data')>(),
  loadOfficialTimelessJewels: async () => read('poe2-timeless-jewels.json'),
}));

type Element = ReactElement<Record<string, any>>;
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== 'object' || !('props' in value)) return [];
  const el = value as Element;
  return [el, ...elements(el.props.children)];
}
function render(socketNodeId?: number) {
  hooks.cursor = 0;
  hooks.effects = [];
  const modal = Poe2JewelWorkshopModal({ socketNodeId, onClose: vi.fn() });
  const fields = elements(modal);
  const byId = (id: string) => fields.find(el => el.props['data-testid'] === 'poe2-workshop-' + id)!;
  return { fields, byId, change: (id: string, value: string | number) => byId(id).props.onChange({ target: { value: String(value) } }) };
}
const options = listDiscoverableJewelSockets(starter(), tree, 'en', { includeUnallocated: true });
const first = options[0]!;
const second = options[1]!;

describe('PoE 2 workshop socket selection and updates', () => {
  beforeEach(() => {
    hooks.slots = [];
    clearJewelWorkshopSession();
    build = starter();
    locale = 'en';
  });

  it.each([
    ['en', 'Kingslayer', 'Ephemeral Contact', 'Desecrated override'],
    ['zh-CN', '弑君者', '短暂接触', '渎灵覆盖'],
    ['zh-TW', '弒君者', '短暫接觸', '褻瀆覆蓋'],
  ] as const)('previews Undying Hate override placements and resets the selection after changing kind in %s', async (language, kingslayer, ephemeral, badge) => {
    locale = language;
    const socket = 60735;
    build.tree.allocatedNodeIds = [socket, 61104];
    const open = () => render(socket);
    open();
    hooks.effects.find(effect => effect.deps.length === 0)!.run();
    await Promise.resolve();
    open().change('kind', 'Undying Hate');
    open().byId('seed').props.onChange({ currentTarget: { value: '15242' } });
    const optionsOf = (view: ReturnType<typeof open>, slot: number) =>
      elements(view.byId(`desecrated-override-${slot}`)).filter(el => el.type === 'option');
    const seededView = open();
    const slot0Options = optionsOf(seededView, 0);
    expect(slot0Options).toHaveLength(26);
    expect(slot0Options.find(el => el.props.value === 'Kingslayer')?.props.children).toBe(kingslayer);
    seededView.change('desecrated-override-0', 'Kingslayer');
    const firstOvView = open();
    expect(optionsOf(firstOvView, 1).find(el => el.props.value === 'Kingslayer')?.props.disabled).toBe(true);
    firstOvView.change('desecrated-override-1', 'Ephemeral Contact');
    const bothOvView = open();
    const preview = bothOvView.byId('solved-notables');
    const rows = elements(preview).filter(el => el.type === 'li');
    expect(rows).toHaveLength(16);
    expect(renderToStaticMarkup(rows[0]!)).toMatch(/Allocated|已分配|已配置/);
    expect(renderToStaticMarkup(rows[1]!)).toContain(ephemeral);
    expect(renderToStaticMarkup(rows[2]!)).toContain(kingslayer);
    expect(renderToStaticMarkup(rows[2]!)).toContain(badge);
    const text = bothOvView.byId('item-preview').props.children as string;
    expect(text).toContain(kingslayer);
    expect(text).toContain(ephemeral);
    if (language !== 'en') expect(text).not.toMatch(/[a-z\[\]|]/i);
    bothOvView.change('kind', 'Heroic Tragedy');
    const htView = open();
    expect(htView.byId('desecrated-override-0')).toBeUndefined();
    htView.change('kind', 'Undying Hate');
    const resetView = open();
    expect(resetView.byId('desecrated-override-0').props.value).toBe('');
    expect(resetView.byId('desecrated-override-1').props.value).toBe('');
  }, 30_000);

  it.each([
    {
      name: 'Storm Scar', rarity: 'RARE', base: 'Time-Lost Ruby', header: 'Radius: Small',
      implicit: '10% increased Damage', original: 'Notable Passive Skills in Radius also grant 3% increased Area of Effect',
      updated: 'Notable Passive Skills in Radius also grant 2% increased Area of Effect',
    },
    {
      name: 'Heroic Tragedy', rarity: 'UNIQUE', base: 'Timeless Jewel', header: 'Limited to: 1 Historic',
      implicit: 'Corrupted Blood cannot be inflicted on you',
      original: 'Remembrancing 500 songworthy deeds by the line of Vorana\nPassives in radius are Conquered by the Kalguur',
      updated: 'Remembrancing 600 songworthy deeds by the line of Vorana',
    },
  ])('preserves imported $name in both preview and equip before and after editing', async fixture => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    try {
      const node = 28544;
      const ruby = fixture.name === 'Storm Scar';
      const raw = ['Rarity: ' + fixture.rarity, fixture.name, fixture.base, fixture.header, 'Implicits: 1',
        fixture.implicit, fixture.original, 'Corrupted'].join('\n');
      const source = parseItemText(raw, 'imported', 'poe2')!;
      if (ruby) Object.assign(source, { nameZh: '风暴之痕', nameZhTw: '風暴之痕' });
      Object.assign(source, { itemLevel: 82, quality: 12, league: 'Standard' });
      expect(source).toMatchObject({ name: fixture.name, rarity: fixture.rarity, implicits: [fixture.implicit], corrupted: true });
      const original = structuredClone(source);
      build = allocateAndSocketJewelInBuild(build, node, source, tree);
      const open = () => render(node);
      open();
      hooks.effects.find(effect => effect.deps.length === 0)!.run();
      await Promise.resolve();
      async function update() {
        open();
        hooks.effects.find(effect => effect.deps[0] === build)!.run();
        await vi.advanceTimersByTimeAsync(200);
        const button = open().byId('equip');
        expect(button.props.disabled).toBe(false);
        button.props.onClick();
        expect(build.tree.socketedJewels?.[node]).toBe('imported');
        expect(previewBuild.tree.socketedJewels?.[node]).toBe('imported');
        expect(build.items.imported).toStrictEqual(previewBuild.items.imported);
        return build.items.imported!;
      }
      const unchanged = await update();
      expect(unchanged).toStrictEqual(original);
      expect(unchanged).not.toBe(source);
      expect(unchanged.implicits).not.toBe(source.implicits);

      if (ruby) open().change('radius', 'Medium');
      open().byId(ruby ? 'roll-0' : 'seed').props.onChange({ currentTarget: { value: ruby ? '2' : '600' } });
      const edited = await update();
      const { explicits, rawText, modLines, ...metadata } = original;
      expect(edited).toMatchObject(metadata);
      expect(edited.explicits).toContain(fixture.updated);
      expect(edited.modLines?.filter(mod => mod.bucket !== 'explicit')).toEqual(modLines?.filter(mod => mod.bucket !== 'explicit'));
      expect(edited.modLines).toContainEqual({ bucket: 'explicit', line: fixture.updated });
      expect(edited.rawText).toContain('Rarity: ' + fixture.rarity + '\n' + fixture.name + '\n' + fixture.base);
      expect(edited.rawText).toContain('Implicits: 1\n' + fixture.implicit);
      expect(edited.rawText).toContain(fixture.updated);
      expect(edited.rawText).not.toContain(fixture.original.split('\n')[0]!);
      expect(edited.rawText).toMatch(/\nCorrupted$/);
      expect(edited.rawText).toContain(ruby ? 'Radius: Medium' : 'Limited to: 1 Historic');
      expect(parse(parseItemText(edited.rawText!, 'reimported', 'poe2'))).toMatchObject(
        ruby ? { radius: 'Medium', rolls: [roll('JewelRadiusAreaofEffect', '2')] } : { seed: 600, conqueror: 'Vorana' });
      expect(source).toStrictEqual(original);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it.each([
    { original: { kind: 'Heroic Tragedy', seed: 2849, conqueror: 'Olroth' }, field: 'kind', value: 'Voices' },
    { original: { kind: 'Time-Lost', base: 'Ruby' }, field: 'base', value: 'Sapphire' },
    { original: { kind: 'Grand Spectrum', base: 'Ruby' }, field: 'base', value: 'Sapphire' },
  ] as const)('preserves $original.kind in the stash when changing $field to $value', async ({ original, field, value }) => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    try {
      const source = { ...craft(original), id: 'original' };
      build = allocateAndSocketJewelInBuild(build, first.nodeId, source, tree);
      const open = () => render(first.nodeId);
      open();
      hooks.effects.find(effect => effect.deps.length === 0)!.run();
      await Promise.resolve();
      async function equip() {
        open();
        hooks.effects.find(effect => effect.deps[0] === build)!.run();
        await vi.advanceTimersByTimeAsync(200);
        const button = open().byId('equip');
        expect(button.props.disabled).toBe(false);
        button.props.onClick();
      }
      if (original.kind === 'Heroic Tragedy') {
        open().byId('seed').props.onChange({ currentTarget: { value: '3750' } });
        open().change('conqueror', 'Medved');
        await equip();
        expect(parse(build.items.original!)).toMatchObject({ seed: 3750, conqueror: 'Medved' });
      } else if (original.kind === 'Time-Lost') {
        open().change('radius', 'Medium');
        await equip();
        expect(parse(build.items.original!)).toMatchObject({ radius: 'Medium' });
      }
      const displaced = structuredClone(build.items.original);
      expect(build.tree.socketedJewels![first.nodeId]).toBe('original');
      open().change(field, value);
      await equip();
      const replacement = build.tree.socketedJewels![first.nodeId]!;
      expect(replacement).toMatch(/^poe2-workshop-/);
      expect(parse(build.items[replacement]!)).toMatchObject({ [field]: value });
      expect(build.items.original).toEqual(displaced);
      expect(Object.keys(build.items)).toHaveLength(2);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('previews the shortest path at level one, equips, updates three times, and preserves a shared tree spec', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    try {
      const path = findShortestPathToNode(tree, new Set([tree.classStartNodeIds.Sorceress!]), first.nodeId);
      expect(first.allocated).toBe(false);
      expect(first.pointsToAllocate).toBeGreaterThan(0);
      expect(first.allocationPath).toEqual(path);
      const initial = render();
      expect(initial.byId('socket').props.value).toBe(first.nodeId);
      expect(renderToStaticMarkup(initial.byId('socket'))).toContain('+' + path.length + ' pts');
      expect(initial.byId('equip').props.children).toBe('Allocate (+' + path.length + ' pts) & socket jewel');
      initial.change('kind', 'The Adorned');

      async function equip() {
        render(first.nodeId);
        hooks.effects.find(effect => effect.deps[0] === build)!.run();
        await vi.advanceTimersByTimeAsync(200);
        expect(previewBuild.tree.allocatedNodeIds).toEqual(path);
        const button = render(first.nodeId).byId('equip');
        expect(button.props.disabled).toBe(false);
        button.props.onClick();
        hooks.slots = [];
      }
      await equip();
      const id = build.tree.socketedJewels![first.nodeId]!;
      expect(id).toMatch(/^poe2-workshop-/);
      expect(build.tree.allocatedNodeIds).toEqual(path);
      for (const effect of [75, 90, 126]) {
        const ui = render(first.nodeId);
        expect(ui.byId('equip').props.children).toBe('Update socketed jewel');
        ui.change('adorned-effect', effect);
        await equip();
        expect(build.tree.socketedJewels![first.nodeId]).toBe(id);
        expect(Object.keys(build.items)).toEqual([id]);
        expect(parse(build.items[id]!)).toMatchObject({ adornedEffect: effect });
      }
      build = { ...build, activeTreeSpecIndex: 0, treeSpecs: [build.tree, structuredClone(build.tree)] };
      expect(resolveReusableSocketJewelId(build, first.nodeId, 'poe2-workshop')).not.toBe(id);
      render(first.nodeId).change('adorned-effect', 117);
      await equip();
      expect(build.tree.socketedJewels![first.nodeId]).not.toBe(id);
      expect(build.treeSpecs![1]!.socketedJewels![first.nodeId]).toBe(id);
      expect(parse(build.items[id]!)).toMatchObject({ adornedEffect: 126 });
      expect(Object.keys(build.items)).toHaveLength(2);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('prioritizes equipped parameters over drafts on open and socket switch in %s', async language => {
    locale = language;
    const tw = language === 'zh-TW';
    const en = language === 'en';
    const equipped = craft({ kind: 'Heroic Tragedy', seed: 2849, conqueror: 'Olroth' });
    const draft = craft({ kind: 'The Adorned', adornedMode: 'cultivated', adornedEffect: 25 });
    build = allocateAndSocketJewelInBuild(build, first.nodeId, { ...equipped, id: 'owned' }, tree);
    savePoe2WorkshopSessionDraft(first.nodeId, draft);
    savePoe2WorkshopSessionDraft(second.nodeId, draft);
    const initial = render(first.nodeId);
    expect(initial.byId('kind').props.value).toBe('Heroic Tragedy');
    expect(initial.byId('hydration-badge').props.children).toBe(en ? 'Editing currently socketed jewel' : tw ? '正在編輯目前插槽已鑲嵌珠寶' : '正在编辑当前插槽已镶嵌珠宝');
    expect(initial.byId('equip').props.children).toBe(en ? 'Update socketed jewel' : tw ? '更新並鑲嵌珠寶' : '更新并镶嵌珠宝');
    hooks.effects.find(effect => effect.deps.length === 0)!.run();
    await Promise.resolve();
    const ready = render();
    expect(ready.fields.some(el => el.type === 'select' && el.props.value === 'Olroth')).toBe(true);
    expect(ready.fields.some(el => el.type === 'input' && el.props.value === '2849')).toBe(true);
    ready.change('socket', second.nodeId);
    const restored = render();
    expect(restored.byId('hydration-badge').props.children).toBe(en ? 'Restored last edited parameters' : tw ? '已恢復上次編輯參數' : '已恢复上次编辑参数');
    expect(restored.byId('adorned-mode').props.value).toBe('cultivated');
    expect(restored.byId('adorned-effect').props.value).toBe(25);
    if (tw) {
      const controls = ['socket', 'kind', 'equip', 'hydration-badge', 'item-preview'].map(id => renderToStaticMarkup(restored.byId(id))).join('');
      expect(controls).toContain('點可點亮');
      expect(controls).not.toMatch(/[点镶宝编参复数华]|制作/u);
    }
    restored.change('adorned-effect', 24);
    render();
    const save = () => hooks.effects.find(effect => effect.deps[0] === true)!.run();
    save();
    expect(parse(getPoe2WorkshopSessionDraft(second.nodeId)!.item)).toMatchObject({ adornedEffect: 24 });
    render().change('kind', 'Megalomaniac');
    render();
    save();
    expect(parse(getPoe2WorkshopSessionDraft(second.nodeId)!.item)).toMatchObject({ adornedEffect: 24 });
    render().change('socket', first.nodeId);
    expect(render().byId('kind').props.value).toBe('Heroic Tragedy');
  });

  it.each(cases)('renders Traditional Chinese previews and controls for $kind', async params => {
    locale = 'zh-TW';
    const jewel = { ...craft(params), id: 'current' };
    build = allocateAndSocketJewelInBuild(starter(), first.nodeId, jewel, tree);
    render(first.nodeId);
    hooks.effects.find(effect => effect.deps.length === 0)!.run();
    await Promise.resolve();
    const ui = render(first.nodeId);
    expect(ui.byId('kind').props.value).toBe(params.kind);
    const content = ui.fields.flatMap(el => [el.props.children].flat().filter(value => typeof value === 'string'));
    expect.soft(content.filter(line => /制作|[点镶宝编参复数华别词缀赋级属选额伤减开标范围护击败蓝红绿过镰转换]|\[[^\]]+\|/.test(line)), params.kind).toEqual([]);
    expect.soft(ui.byId('item-preview').props.children, params.kind).not.toMatch(/[A-Za-z]{4}/);
  });

  it('keeps an imported Zorath visible when metadata lacks that leader', async () => {
    locale = 'zh-TW';
    const jewel = craft({ kind: 'Undying Hate', seed: 9800, conqueror: 'Zorath' });
    build = allocateAndSocketJewelInBuild(build, first.nodeId, jewel, tree);
    render(first.nodeId);
    hooks.effects.find(effect => effect.deps.length === 0)!.run();
    await Promise.resolve();
    const ui = render(first.nodeId);
    expect(ui.fields.some(el => el.type === 'select' && el.props.value === 'Zorath')).toBe(true);
    expect(ui.byId('item-preview').props.children).toContain('佐拉斯');
    expect(ui.fields.some(el => el.props.role === 'alert')).toBe(true);
    expect(ui.byId('equip').props.disabled).toBe(true);
  });

  it('includes a requested remote socket but excludes Sinister and basic sockets', () => {
    const remote = options.at(-1)!;
    expect(options.length).toBeGreaterThan(12);
    expect(render(remote.nodeId).byId('socket').props.value).toBe(remote.nodeId);
    hooks.slots = [];
    build.tree.allocatedNodeIds = [first.nodeId, second.nodeId, 17788, 62152];
    build.tree.socketedJewels = { [first.nodeId]: 'voices' };
    build.items.voices = { ...craft({ kind: 'Voices', voicesCount: 4 }), id: 'voices' };
    const ui = render(17788);
    expect(ui.byId('socket').props.value).toBe(second.nodeId);
    expect(ui.byId('equip').props.children).toBe('Create & socket jewel');
    const ids = elements(ui.byId('socket')).filter(el => el.type === 'option').map(el => el.props.value);
    expect(ids.slice(0, 2)).toEqual([second.nodeId, first.nodeId]);
    expect(ids).not.toContain(17788);
    expect(ids).not.toContain(62152);
  });

  it('preserves untouched corruptedRange and unscalable Time-Lost rolls across sibling edits and share round-trips, and keeps originals in stash when an out-of-range roll is replaced (R3-1)', () => {
    // Case 1: {corruptedRange:1.2}{range:1} (6-9)% -> 11% Critical Damage Bonus
    const corruptRaw = [
      'Rarity: RARE',
      'Storm Scar',
      'Time-Lost Ruby',
      'Radius: Small',
      'Implicits: 1',
      '10% increased Damage',
      'Notable Passive Skills in Radius also grant 3% increased Area of Effect',
      '{corruptedRange:1.2}{range:1}Notable Passive Skills in Radius also grant (6-9)% increased Critical Damage Bonus',
      'Corrupted',
    ].join('\n');
    const importedCorrupt = parseItemText(corruptRaw, 'imp_item_1', 'poe2')!;
    expect(importedCorrupt.explicits).toContain('Notable Passive Skills in Radius also grant 11% increased Critical Damage Bonus');

    const hydrated1 = parse(importedCorrupt)!;
    expect(hydrated1.kind).toBe('Time-Lost');
    expect(hydrated1.rolls?.map(r => r.value)).toEqual(['3', '11']);

    // Edit ONLY Area of Effect 3% -> 2%, leaving 11% Critical Damage Bonus untouched
    const editedRolls1 = [
      { mod: hydrated1.rolls![0]!.mod, value: '2' },
      hydrated1.rolls![1]!,
    ];
    const built1 = buildTimeLostItem('Ruby', 'Small', editedRolls1);
    const merged1 = mergePoe2WorkshopItemWithSource(built1, importedCorrupt, {
      edited: true,
      tree,
      rolls: editedRolls1,
    });
    expect(merged1).not.toBe(built1);
    expect(merged1.name).toBe('Storm Scar');
    expect(merged1.implicits).toEqual(['10% increased Damage']);
    expect(merged1.corrupted).toBe(true);
    expect(merged1.explicits).toEqual([
      'Notable Passive Skills in Radius also grant 2% increased Area of Effect',
      'Notable Passive Skills in Radius also grant 11% increased Critical Damage Bonus',
    ]);
    // Share-code XML export + reimport still resolves to 11% (NOT 9%!)
    const b1 = allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...merged1, id: 'imp_item_1' }, tree);
    const { build: reimp1, xml: xml1 } = importBuildFromCode(encodeBuildToPobCode(b1));
    expect(xml1).toContain('{corruptedRange:1.2}{range:1}Notable Passive Skills in Radius also grant (6-9)% increased Critical Damage Bonus');
    const reimpJewel1 = Object.values(reimp1.items)[0]!;
    expect(reimpJewel1.explicits).toContain('Notable Passive Skills in Radius also grant 11% increased Critical Damage Bonus');

    // Case 2: {unscalable} flat 11% Critical Damage Bonus AND Issue #45 {unscalable} in-range Sapphire lines
    const unscalableRaw = [
      'Rarity: RARE',
      'Storm Scar',
      'Time-Lost Ruby',
      'Radius: Small',
      'Implicits: 1',
      '10% increased Damage',
      'Notable Passive Skills in Radius also grant 3% increased Area of Effect',
      '{unscalable}Notable Passive Skills in Radius also grant 11% increased Critical Damage Bonus',
      'Corrupted',
    ].join('\n');
    const importedUnscalable = parseItemText(unscalableRaw, 'imp_item_2', 'poe2')!;
    const hydrated2 = parse(importedUnscalable)!;
    expect(hydrated2.rolls?.map(r => r.value)).toEqual(['3', '11']);
    const editedRolls2 = [{ mod: hydrated2.rolls![0]!.mod, value: '2' }, hydrated2.rolls![1]!];
    const merged2 = mergePoe2WorkshopItemWithSource(
      buildTimeLostItem('Ruby', 'Small', editedRolls2),
      importedUnscalable,
      { edited: true, tree, rolls: editedRolls2 },
    );
    expect(merged2.explicits).toContain('Notable Passive Skills in Radius also grant 11% increased Critical Damage Bonus');
    expect(merged2.modLines?.some(m => m.unscalable && m.line.includes('11% increased Critical Damage Bonus'))).toBe(true);
    expect(merged2.rawText).toContain('{unscalable}Notable Passive Skills in Radius also grant 11% increased Critical Damage Bonus');

    // Case 3: Editing/removing the out-of-range 11% roll itself returns builtItem so caller mints a fresh ID and preserves original in Build Stash
    const clampedRolls = [
      hydrated1.rolls![0]!,
      { mod: hydrated1.rolls![1]!.mod, value: '9' },
    ];
    const builtClamped = buildTimeLostItem('Ruby', 'Small', clampedRolls);
    const notMerged = mergePoe2WorkshopItemWithSource(builtClamped, importedCorrupt, {
      edited: true,
      tree,
      rolls: clampedRolls,
    });
    expect(notMerged).toBe(builtClamped);
  });

  it('synchronizes The Adorned corruption flag on Vaal Cultivation mode switches while preserving independent corruption on roll-only edits (R3-3)', () => {
    const uncultivated = { ...craft({ kind: 'The Adorned', adornedMode: 'uncultivated', adornedEffect: 70 }), id: 'adorned-1' };
    expect(uncultivated.corrupted).toBe(false);

    // Switch Uncultivated -> Cultivated: must set corrupted = true and emit terminal Corrupted in rawText & XML
    const builtCultivated = craft({ kind: 'The Adorned', adornedMode: 'cultivated', adornedEffect: 16 });
    const mergedCultivated = mergePoe2WorkshopItemWithSource(builtCultivated, uncultivated, { edited: true, tree });
    expect(mergedCultivated.corrupted).toBe(true);
    expect(mergedCultivated.variant).toBe(2);
    expect(mergedCultivated.rawText).toMatch(/\bCorrupted\s*$/);

    // Switch Cultivated -> Uncultivated: must set corrupted = false and remove terminal Corrupted
    const builtBackUncultivated = craft({ kind: 'The Adorned', adornedMode: 'uncultivated', adornedEffect: 85 });
    const mergedUncultivated = mergePoe2WorkshopItemWithSource(builtBackUncultivated, mergedCultivated, { edited: true, tree });
    expect(mergedUncultivated.corrupted).toBe(false);
    expect(mergedUncultivated.variant).toBe(1);
    expect(mergedUncultivated.rawText).not.toMatch(/\bCorrupted\s*$/);

    // Ordinary roll-only edit on an independently corrupted Uncultivated Adorned preserves its source corruption
    const vaalCorruptedUncultivated = { ...uncultivated, corrupted: true };
    const rollEdited = mergePoe2WorkshopItemWithSource(builtBackUncultivated, vaalCorruptedUncultivated, { edited: true, tree });
    expect(rollEdited.corrupted).toBe(true);
  });

  it('preserves all Issue #45 {unscalable} radius upgrade and penalty flags across sibling roll edits and XML round-trips for Medium and Large Sapphires (R4-3)', () => {
    // 1. Medium Issue #45 Time-Lost Sapphire (2 {unscalable} flags)
    const mediumRaw = [
      'Rarity: RARE',
      'Storm Scar',
      'Time-Lost Sapphire',
      'Radius: Medium',
      'Implicits: 0',
      '{unscalable}Upgrades Radius to Medium',
      'Notable Passive Skills in Radius also grant 6% faster start of Energy Shield Recharge',
      '{unscalable}24% increased Effect of Small Passive Skills in Radius',
      'Small Passive Skills in Radius also grant Add 1% of maximum Energy Shield to your Stun Threshold',
    ].join('\n');
    const mediumImported = parseItemText(mediumRaw, 'imp_sapphire_med', 'poe2')!;
    expect(mediumImported.modLines?.filter(m => m.unscalable)).toHaveLength(2);

    const hydratedMed = parse(mediumImported)!;
    expect(hydratedMed.kind).toBe('Time-Lost');
    expect(hydratedMed.radius).toBe('Medium');
    const editedMedRolls = [
      { mod: hydratedMed.rolls![0]!.mod, value: '7' },
      hydratedMed.rolls![1]!,
      hydratedMed.rolls![2]!,
    ];
    const mergedMed = mergePoe2WorkshopItemWithSource(
      buildTimeLostItem('Sapphire', 'Medium', editedMedRolls),
      mediumImported,
      { edited: true, tree, rolls: editedMedRolls },
    );
    expect(mergedMed.modLines?.filter(m => m.unscalable)).toHaveLength(2);
    const bMed = allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...mergedMed, id: 'imp_sapphire_med' }, tree);
    const { build: reimpMed, xml: xmlMed } = importBuildFromCode(encodeBuildToPobCode(bMed));
    expect(xmlMed).toContain('{unscalable}Upgrades Radius to Medium');
    expect(xmlMed).toContain('{unscalable}24% increased Effect of Small Passive Skills in Radius');
    expect(Object.values(reimpMed.items)[0]!.modLines?.filter(m => m.unscalable)).toHaveLength(2);

    // 2. Large Issue #45 Time-Lost Sapphire (3 {unscalable} flags including 25% reduced Effect penalty)
    const largeRaw = [
      'Rarity: RARE',
      'Storm Scar',
      'Time-Lost Sapphire',
      'Radius: Large',
      'Implicits: 0',
      '{unscalable}Upgrades Radius to Large',
      '{unscalable}25% reduced Effect of Small Passive Skills in Radius',
      'Notable Passive Skills in Radius also grant 6% faster start of Energy Shield Recharge',
      '{unscalable}24% increased Effect of Small Passive Skills in Radius',
      'Small Passive Skills in Radius also grant Add 1% of maximum Energy Shield to your Stun Threshold',
    ].join('\n');
    const largeImported = parseItemText(largeRaw, 'imp_sapphire_lrg', 'poe2')!;
    expect(largeImported.modLines?.filter(m => m.unscalable)).toHaveLength(3);

    const hydratedLrg = parse(largeImported)!;
    expect(hydratedLrg.radius).toBe('Large');
    const editedLrgRolls = [
      { mod: hydratedLrg.rolls![0]!.mod, value: '7' },
      hydratedLrg.rolls![1]!,
      hydratedLrg.rolls![2]!,
    ];
    const mergedLrg = mergePoe2WorkshopItemWithSource(
      buildTimeLostItem('Sapphire', 'Large', editedLrgRolls),
      largeImported,
      { edited: true, tree, rolls: editedLrgRolls },
    );
    expect(mergedLrg.modLines?.filter(m => m.unscalable)).toHaveLength(3);
    const bLrg = allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...mergedLrg, id: 'imp_sapphire_lrg' }, tree);
    const { build: reimpLrg, xml: xmlLrg } = importBuildFromCode(encodeBuildToPobCode(bLrg));
    expect(xmlLrg).toContain('{unscalable}Upgrades Radius to Large');
    expect(xmlLrg).toContain('{unscalable}25% reduced Effect of Small Passive Skills in Radius');
    expect(xmlLrg).toContain('{unscalable}24% increased Effect of Small Passive Skills in Radius');
    expect(Object.values(reimpLrg.items)[0]!.modLines?.filter(m => m.unscalable)).toHaveLength(3);
  });

  it('hydrates base/radius, renders stash-preservation warning, and keeps original in stash when replacing a 0-recognized-roll Time-Lost jewel (R4-6)', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    try {
      const customRuby = parseItemText(
        [
          'Rarity: RARE',
          'Storm Scar',
          'Time-Lost Ruby',
          'Radius: Small',
          'Implicits: 1',
          '10% increased Damage',
          'Grants 13% increased Damage while stationary',
          'Corrupted',
        ].join('\n'),
        'imp_custom_ruby',
        'poe2',
      )!;
      const original = structuredClone(customRuby);
      expect(parse(customRuby)).toBeNull();
      build = allocateAndSocketJewelInBuild(build, first.nodeId, customRuby, tree);

      // Opening Workshop immediately identifies Time-Lost Ruby and renders the stash-preservation notice
      const opened = render(first.nodeId);
      expect(opened.byId('kind').props.value).toBe('Time-Lost');
      expect(opened.byId('base').props.value).toBe('Ruby');
      expect(opened.byId('radius').props.value).toBe('Small');
      expect(opened.byId('stash-preserve-notice')).toBeDefined();

      // Re-selecting Time-Lost keeps the notice visible and saving mints a fresh ID while preserving original in stash
      opened.change('kind', 'Time-Lost');
      const afterSelect = render(first.nodeId);
      expect(afterSelect.byId('stash-preserve-notice')).toBeDefined();

      hooks.effects.find(effect => effect.deps[0] === build)!.run();
      await vi.advanceTimersByTimeAsync(200);
      const equipBtn = render(first.nodeId).byId('equip');
      expect(equipBtn.props.disabled).toBe(false);
      equipBtn.props.onClick();

      const newId = build.tree.socketedJewels![first.nodeId]!;
      expect(newId).toMatch(/^poe2-workshop-/);
      expect(build.items.imp_custom_ruby).toEqual(original);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('hydrates raw-only Undying Hate Selected Variant, Selected Alt Variant and legacy variantAlt identically to the solver', () => {
    const rawBody = [
      'Rarity: UNIQUE',
      'Undying Hate',
      'Timeless Jewel',
      'Limited to: 1 Historic',
      'Glorifying the defilement of 100 souls in tribute to Amanamu',
      'Passives in radius are Conquered by the Abyssals',
      '{variant:2}One Conquered Notable Passive Skill becomes Certain Hand',
      '{variant:3}One Conquered Notable Passive Skill becomes Kingslayer',
    ].join('\n');

    for (const item of [
      {
        id: 'raw-alt', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
        slotType: 'Any' as const, quality: 0, implicits: [], explicits: [], selectedVariant: 1,
        rawText: 'Selected Variant: 1\nSelected Alt Variant: 2\n' + rawBody,
      },
      {
        id: 'legacy-alt', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
        slotType: 'Any' as const, quality: 0, implicits: [], explicits: [], selectedVariant: 1, variantAlt: 2,
        rawText: rawBody,
      } as Item,
      {
        id: 'raw-primary', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
        slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
        rawText: 'Selected Variant: 2\n' + rawBody,
      },
    ]) {
      expect(parse(item)).toMatchObject({
        kind: 'Undying Hate',
        seed: 100,
        conqueror: 'Amanamu',
        desecratedOverrides: ['Certain Hand', ''],
      });
    }

    // Padded headers & numbered/compact alt variant headers match codec parsing
    for (const header of [
      'Selected Variant: 2  \n',
      'Selected Variant: 1  \nSelected Alt Variant 2: 2  \n',
      'Selected Variant: 1\nSelected Alt VariantTwo: 2\n',
    ]) {
      expect(parse({
        id: 'raw-padded', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
        slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
        rawText: header + rawBody,
      })).toMatchObject({
        kind: 'Undying Hate',
        seed: 100,
        conqueror: 'Amanamu',
        desecratedOverrides: ['Certain Hand', ''],
      });
    }
  });

  it('preserves active raw-only modifiers across seed-only Workshop save and XML round-trip for legacy variantAlt and item.variant precedence', () => {
    const rawBody = [
      'Rarity: UNIQUE',
      'Undying Hate',
      'Timeless Jewel',
      'Limited to: 1 Historic',
      'Glorifying the defilement of 100 souls in tribute to Amanamu',
      'Passives in radius are Conquered by the Abyssals',
      '{variant:2}One Conquered Notable Passive Skill becomes Certain Hand',
      '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
      '{variant:3}Conquered Notable Passive Skills also grant +99 to Intelligence',
    ].join('\n');

    // Case 1: selectedVariant: 1 + legacy variantAlt: 2 (no raw variant headers) -> seed 100 -> 101 keeps +13 Int & Certain Hand
    const legacyAltSource = {
      id: 'uh-legacy-alt', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
      slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
      selectedVariant: 1, variantAlt: 2, rawText: rawBody,
    } as Item;
    const built101WithOv = craft({ kind: 'Undying Hate', seed: 101, conqueror: 'Amanamu', desecratedOverrides: ['Certain Hand', ''] });
    const mergedLegacy = mergePoe2WorkshopItemWithSource(built101WithOv, legacyAltSource, { edited: true, tree });
    expect(mergedLegacy.explicits).toContain('Conquered Notable Passive Skills also grant +13 to Intelligence');
    expect(mergedLegacy.explicits).not.toContain('Conquered Notable Passive Skills also grant +99 to Intelligence');
    expect(mergedLegacy.explicits).toContain('{desecrated}One Conquered Notable Passive Skill becomes Certain Hand');
    const b1 = allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...mergedLegacy, id: 'uh-legacy-alt' }, tree);
    const reimp1 = importBuildFromCode(encodeBuildToPobCode(b1)).build;
    expect(Object.values(reimp1.items)[0]!.explicits).toContain('Conquered Notable Passive Skills also grant +13 to Intelligence');

    // Case 2: variant: 3 overriding selectedVariant: 1 (no raw variant headers) -> seed 100 -> 101 keeps +99 Int
    const variantOverrideSource: Item = {
      id: 'uh-var-3', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
      slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
      variant: 3, selectedVariant: 1, rawText: rawBody,
    };
    const built101Plain = craft({ kind: 'Undying Hate', seed: 101, conqueror: 'Amanamu', desecratedOverrides: ['', ''] });
    const mergedVar3 = mergePoe2WorkshopItemWithSource(built101Plain, variantOverrideSource, { edited: true, tree });
    expect(mergedVar3.explicits).toContain('Conquered Notable Passive Skills also grant +99 to Intelligence');
    expect(mergedVar3.explicits).not.toContain('Conquered Notable Passive Skills also grant +13 to Intelligence');
    const b2 = allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...mergedVar3, id: 'uh-var-3' }, tree);
    const reimp2 = importBuildFromCode(encodeBuildToPobCode(b2)).build;
    expect(Object.values(reimp2.items)[0]!.explicits).toContain('Conquered Notable Passive Skills also grant +99 to Intelligence');

    // Case 3: Fifth alternate variant (raw 5-alt headers AND structured variant + 5 variantAlts) survives seed-only save & XML round-trip
    const fiveAltHeaders = [
      'Selected Variant: 1',
      'Selected Alt Variant: 2',
      'Selected Alt VariantTwo: 4',
      'Selected Alt VariantThree: 5',
      'Selected Alt VariantFour: 6',
      'Selected Alt VariantFive: 3',
    ].join('\n');
    for (const [label, fiveAltSource] of [
      ['raw 5 alts', {
        id: 'uh-5-raw', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
        slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
        rawText: rawBody.replace('Limited to: 1 Historic', fiveAltHeaders + '\nLimited to: 1 Historic'),
      } as Item],
      ['structured 5 alts', {
        id: 'uh-5-struct', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
        slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
        variant: 1, variantAlts: [2, 4, 5, 6, 3], rawText: rawBody,
      } as Item],
    ] as const) {
      const merged5 = mergePoe2WorkshopItemWithSource(built101WithOv, fiveAltSource, { edited: true, tree });
      expect(merged5.explicits, label).toContain('Conquered Notable Passive Skills also grant +13 to Intelligence');
      expect(merged5.explicits, label).toContain('Conquered Notable Passive Skills also grant +99 to Intelligence');
      expect(merged5.explicits, label).toContain('{desecrated}One Conquered Notable Passive Skill becomes Certain Hand');
      const b5 = allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...merged5, id: fiveAltSource.id }, tree);
      const reimp5 = importBuildFromCode(encodeBuildToPobCode(b5)).build;
      const reimpItem = Object.values(reimp5.items)[0]!;
      expect(reimpItem.explicits, label).toContain('Conquered Notable Passive Skills also grant +13 to Intelligence');
      expect(reimpItem.explicits, label).toContain('Conquered Notable Passive Skills also grant +99 to Intelligence');
    }

    // Case 4: Duplicate slot 2 alias overwrite (Selected Alt Variant 2: 2 then Selected Alt VariantTwo: 3) keeps only variant 3 (+99, no Certain Hand)
    const dupAliasSource: Item = {
      id: 'uh-dup-slot', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
      slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
      rawText: rawBody.replace(
        'Limited to: 1 Historic',
        'Selected Variant: 1\nSelected Alt Variant 2: 2\nSelected Alt VariantTwo: 3\nLimited to: 1 Historic',
      ),
    };
    expect(parse(dupAliasSource)).toMatchObject({ kind: 'Undying Hate', seed: 100, desecratedOverrides: ['', ''] });
    const mergedDup = mergePoe2WorkshopItemWithSource(built101Plain, dupAliasSource, { edited: true, tree });
    expect(mergedDup.explicits).toContain('Conquered Notable Passive Skills also grant +99 to Intelligence');
    expect(mergedDup.explicits).not.toContain('Conquered Notable Passive Skills also grant +13 to Intelligence');
    expect(mergedDup.explicits.join('\n')).not.toContain('Certain Hand');

    // Case 5: Mixed legacy variantAlt: 2 + raw Selected Alt VariantTwo: 3 preserves BOTH alternates through save & XML
    const mixedLegacySource = {
      id: 'uh-mixed-legacy', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
      slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
      selectedVariant: 1, variantAlt: 2,
      rawText: rawBody.replace('Limited to: 1 Historic', 'Selected Alt VariantTwo: 3\nLimited to: 1 Historic'),
    } as Item;
    expect(parse(mixedLegacySource)).toMatchObject({ kind: 'Undying Hate', seed: 100, desecratedOverrides: ['Certain Hand', ''] });
    const mergedMixed = mergePoe2WorkshopItemWithSource(built101WithOv, mixedLegacySource, { edited: true, tree });
    expect(mergedMixed.explicits).toContain('Conquered Notable Passive Skills also grant +13 to Intelligence');
    expect(mergedMixed.explicits).toContain('Conquered Notable Passive Skills also grant +99 to Intelligence');
    const bMixed = allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...mergedMixed, id: 'uh-mixed-legacy' }, tree);
    const reimpMixed = Object.values(importBuildFromCode(encodeBuildToPobCode(bMixed)).build.items)[0]!;
    expect(reimpMixed.explicits).toContain('Conquered Notable Passive Skills also grant +13 to Intelligence');
    expect(reimpMixed.explicits).toContain('Conquered Notable Passive Skills also grant +99 to Intelligence');

    // Case 6: Group-scoped, version-gated, and no-selection raw-only jewels NEVER hydrate or persist inactive Certain Hand
    for (const [label, rawText, expectedGrant] of [
      [
        'group-scoped',
        [
          'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel',
          'Selected Variant Group: 1 = 2', 'Selected Variant Group: 2 = 3',
          'Limited to: 1 Historic',
          'Glorifying the defilement of 100 souls in tribute to Amanamu',
          'Passives in radius are Conquered by the Abyssals',
          '{group:1}{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
          '{group:2}{variant:2}One Conquered Notable Passive Skill becomes Certain Hand',
          '{group:2}{variant:3}Conquered Notable Passive Skills also grant +99 to Intelligence',
        ].join('\n'),
        ['+13 to Intelligence', '+99 to Intelligence'],
      ],
      [
        'version-gated',
        [
          'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel',
          'Version: 1', 'Version: 2', 'Selected Version: 2', 'Selected Variant: 2',
          'Limited to: 1 Historic',
          'Glorifying the defilement of 100 souls in tribute to Amanamu',
          'Passives in radius are Conquered by the Abyssals',
          '{version:1}{variant:2}One Conquered Notable Passive Skill becomes Certain Hand',
          '{version:1}{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
          '{version:2}{variant:2}Conquered Notable Passive Skills also grant +99 to Intelligence',
        ].join('\n'),
        ['+99 to Intelligence'],
      ],
      [
        'no-selection',
        rawBody,
        [],
      ],
    ] as const) {
      const gateSource: Item = {
        id: 'uh-gate', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
        slotType: 'Any' as const, quality: 0, implicits: [], explicits: [], rawText,
      };
      expect(parse(gateSource), label).toMatchObject({ kind: 'Undying Hate', seed: 100, desecratedOverrides: ['', ''] });
      const mergedGate = mergePoe2WorkshopItemWithSource(built101Plain, gateSource, { edited: true, tree });
      expect(mergedGate.explicits.join('\n'), label).not.toContain('Certain Hand');
      for (const expectedLine of expectedGrant) {
        expect(mergedGate.explicits.join('\n'), label).toContain(expectedLine);
      }
    }

    // Case 7: Allow Duplicate Variants: true preserves modifier multiplicity through Workshop save & XML round-trip
    const dupAllowedSource: Item = {
      id: 'uh-dup-allowed', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE' as const,
      slotType: 'Any' as const, quality: 0, implicits: [], explicits: [],
      rawText: [
        'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel',
        'Allow Duplicate Variants: true', 'Selected Variant: 2', 'Selected Alt Variant: 2',
        'Limited to: 1 Historic',
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
      ].join('\n'),
    };
    const mergedDupAllowed = mergePoe2WorkshopItemWithSource(built101Plain, dupAllowedSource, { edited: true, tree });
    expect(mergedDupAllowed.explicits.filter(line => line.includes('+13 to Intelligence'))).toHaveLength(2);
    const bDup = allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...mergedDupAllowed, id: 'uh-dup-allowed' }, tree);
    const reimpDup = Object.values(importBuildFromCode(encodeBuildToPobCode(bDup)).build.items)[0]!;
    expect(reimpDup.explicits.filter(line => line.includes('+13 to Intelligence'))).toHaveLength(2);

    // Case 8: Tagged structured modifiers (selected base, implicit base 1, selected version, group overlap,
    // and Allow Duplicate Variants: true) materialize active modifiers cleanly through Workshop save & XML import
    const structBaseSelected: Item = {
      id: 'uh-s-base2', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
      slotType: 'Any', quality: 0, implicits: [],
      explicits: [
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{base:1}One Conquered Notable Passive Skill becomes Certain Hand',
        '{base:1}Conquered Notable Passive Skills also grant +99 to Intelligence',
        '{base:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
      ],
      rawText: [
        'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Limited to: 1 Historic',
        'Base Variant: One', 'Base Variant: Two', 'Selected Base Variant: 2',
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{base:1}One Conquered Notable Passive Skill becomes Certain Hand',
        '{base:1}Conquered Notable Passive Skills also grant +99 to Intelligence',
        '{base:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
      ].join('\n'),
    };
    expect(parse(structBaseSelected)).toMatchObject({ kind: 'Undying Hate', seed: 100, desecratedOverrides: ['', ''] });
    const mergedSBase2 = mergePoe2WorkshopItemWithSource(built101Plain, structBaseSelected, { edited: true, tree });
    expect(mergedSBase2.explicits).toContain('Conquered Notable Passive Skills also grant +13 to Intelligence');
    expect(mergedSBase2.explicits.join('\n')).not.toContain('+99 to Intelligence');
    expect(mergedSBase2.explicits.join('\n')).not.toContain('Certain Hand');
    const reimpSBase2 = Object.values(importBuildFromCode(encodeBuildToPobCode(
      allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...mergedSBase2, id: 'uh-s-base2' }, tree),
    )).build.items)[0]!;
    expect(reimpSBase2.explicits).toContain('Conquered Notable Passive Skills also grant +13 to Intelligence');
    expect(reimpSBase2.explicits.join('\n')).not.toContain('+99 to Intelligence');
    expect(reimpSBase2.explicits.join('\n')).not.toContain('Certain Hand');

    const structBaseImplicit: Item = {
      id: 'uh-s-base1', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
      slotType: 'Any', quality: 0, implicits: [],
      explicits: [
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{base:1}Conquered Notable Passive Skills also grant +13 to Intelligence',
        '{base:2}One Conquered Notable Passive Skill becomes Certain Hand',
        '{base:2}Conquered Notable Passive Skills also grant +99 to Intelligence',
      ],
    };
    expect(parse(structBaseImplicit)).toMatchObject({ kind: 'Undying Hate', seed: 100, desecratedOverrides: ['', ''] });
    const mergedSBase1 = mergePoe2WorkshopItemWithSource(built101Plain, structBaseImplicit, { edited: true, tree });
    expect(mergedSBase1.explicits).toContain('Conquered Notable Passive Skills also grant +13 to Intelligence');
    expect(mergedSBase1.explicits.join('\n')).not.toContain('+99 to Intelligence');
    expect(mergedSBase1.explicits.join('\n')).not.toContain('Certain Hand');
    const reimpSBase1 = Object.values(importBuildFromCode(encodeBuildToPobCode(
      allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...mergedSBase1, id: 'uh-s-base1' }, tree),
    )).build.items)[0]!;
    expect(reimpSBase1.explicits).toContain('Conquered Notable Passive Skills also grant +13 to Intelligence');
    expect(reimpSBase1.explicits.join('\n')).not.toContain('+99 to Intelligence');
    expect(reimpSBase1.explicits.join('\n')).not.toContain('Certain Hand');

    const structVersion: Item = {
      id: 'uh-s-ver2', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
      slotType: 'Any', quality: 0, implicits: [],
      explicits: [
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{version:1}{variant:2}One Conquered Notable Passive Skill becomes Certain Hand',
        '{version:1}{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
        '{version:2}{variant:2}Conquered Notable Passive Skills also grant +99 to Intelligence',
      ],
      rawText: [
        'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Limited to: 1 Historic',
        'Version: First', 'Version: Second', 'Selected Version: 2', 'Selected Variant: 2',
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{version:1}{variant:2}One Conquered Notable Passive Skill becomes Certain Hand',
        '{version:1}{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
        '{version:2}{variant:2}Conquered Notable Passive Skills also grant +99 to Intelligence',
      ].join('\n'),
    };
    expect(parse(structVersion)).toMatchObject({ kind: 'Undying Hate', seed: 100, desecratedOverrides: ['', ''] });
    const mergedSVer2 = mergePoe2WorkshopItemWithSource(built101Plain, structVersion, { edited: true, tree });
    expect(mergedSVer2.explicits).toContain('Conquered Notable Passive Skills also grant +99 to Intelligence');
    expect(mergedSVer2.explicits.join('\n')).not.toContain('+13 to Intelligence');
    expect(mergedSVer2.explicits.join('\n')).not.toContain('Certain Hand');
    const reimpSVer2 = Object.values(importBuildFromCode(encodeBuildToPobCode(
      allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...mergedSVer2, id: 'uh-s-ver2' }, tree),
    )).build.items)[0]!;
    expect(reimpSVer2.explicits).toContain('Conquered Notable Passive Skills also grant +99 to Intelligence');
    expect(reimpSVer2.explicits.join('\n')).not.toContain('+13 to Intelligence');
    expect(reimpSVer2.explicits.join('\n')).not.toContain('Certain Hand');

    const taggedStructDup: Item = {
      id: 'uh-s-dup', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
      slotType: 'Any', quality: 0, implicits: [], selectedVariant: 2, variantAlts: [2],
      explicits: [
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
      ],
      rawText: [
        'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Limited to: 1 Historic',
        'Allow Duplicate Variants: true',
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
      ].join('\n'),
    };
    const mergedSDup = mergePoe2WorkshopItemWithSource(built101Plain, taggedStructDup, { edited: true, tree });
    expect(mergedSDup.explicits.filter(line => line === 'Conquered Notable Passive Skills also grant +13 to Intelligence')).toHaveLength(2);
    expect(mergedSDup.modLines?.filter(mod => mod.bucket === 'explicit' && mod.line.includes('+13 to Intelligence'))).toHaveLength(2);
    const reimpSDup = Object.values(importBuildFromCode(encodeBuildToPobCode(
      allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...mergedSDup, id: 'uh-s-dup' }, tree),
    )).build.items)[0]!;
    expect(reimpSDup.explicits.filter(line => line.includes('+13 to Intelligence'))).toHaveLength(2);

    // Case 9: Codec-origin provenance (crafted/unscalable, desecrated, enchant bucket in explicits,
    // and roll-range corruptionSource) AND normalized modLines duplicate expansion survive seed-only save & XML import
    const codecProvRaw = [
      'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Limited to: 1 Historic',
      'Glorifying the defilement of 100 souls in tribute to Amanamu',
      'Passives in radius are Conquered by the Abyssals',
      '{crafted}{unscalable}Conquered Notable Passive Skills also grant +13 to Intelligence',
      '{desecrated}Adds 1 to 3 Physical Damage',
      '{enchant}+7 to maximum Mana',
      '{range:0.5}+(10-20) to maximum Life',
    ].join('\n');
    const codecProvSource = parseItemText(codecProvRaw, 'uh-codec-prov', 'poe2')!;
    const mergedCodecProv = mergePoe2WorkshopItemWithSource(built101Plain, codecProvSource, { edited: true, tree });
    expect(mergedCodecProv.modLines?.find(m => m.line.includes('+13 to Intelligence'))).toMatchObject({
      bucket: 'explicit', crafted: true, unscalable: true,
    });
    expect(mergedCodecProv.modLines?.find(m => m.line.includes('Adds 1 to 3 Physical Damage'))).toMatchObject({
      bucket: 'explicit', desecrated: true,
    });
    expect(mergedCodecProv.modLines?.filter(m => m.line.includes('+7 to maximum Mana'))).toEqual([
      expect.objectContaining({ bucket: 'enchant', line: '+7 to maximum Mana' }),
    ]);
    expect(mergedCodecProv.rawText).toContain('{range:0.5}+(10-20) to maximum Life');
    const reimpCodecProv = Object.values(importBuildFromCode(encodeBuildToPobCode(
      allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...mergedCodecProv, id: 'uh-codec-prov' }, tree),
    )).build.items)[0]!;
    expect(reimpCodecProv.modLines?.find(m => m.line.includes('+13 to Intelligence'))).toMatchObject({
      bucket: 'explicit', crafted: true, unscalable: true,
    });
    expect(reimpCodecProv.modLines?.find(m => m.line.includes('Adds 1 to 3 Physical Damage'))).toMatchObject({
      bucket: 'explicit', desecrated: true,
    });
    expect(reimpCodecProv.modLines?.filter(m => m.line.includes('+7 to maximum Mana'))).toEqual([
      expect.objectContaining({ bucket: 'enchant', line: '+7 to maximum Mana' }),
    ]);
    expect(reimpCodecProv.rawText).toContain('{range:0.5}+(10-20) to maximum Life');

    // Normalized modLines paired with selector-tagged duplicate-allowed explicit propagates crafted+unscalable to both copies
    const cleanModDupSource: Item = {
      id: 'uh-clean-mod-dup', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
      slotType: 'Any', quality: 0, implicits: [], selectedVariant: 2, variantAlts: [2],
      explicits: [
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
      ],
      modLines: [
        { line: 'Glorifying the defilement of 100 souls in tribute to Amanamu', bucket: 'explicit' },
        { line: 'Passives in radius are Conquered by the Abyssals', bucket: 'explicit' },
        { line: 'Conquered Notable Passive Skills also grant +13 to Intelligence', bucket: 'explicit', crafted: true, unscalable: true },
      ],
      rawText: [
        'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Limited to: 1 Historic',
        'Allow Duplicate Variants: true',
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{variant:2}{crafted}{unscalable}Conquered Notable Passive Skills also grant +13 to Intelligence',
      ].join('\n'),
    };
    const mergedCleanModDup = mergePoe2WorkshopItemWithSource(built101Plain, cleanModDupSource, { edited: true, tree });
    expect(mergedCleanModDup.modLines?.filter(m => m.line.includes('+13 to Intelligence'))).toEqual([
      expect.objectContaining({ bucket: 'explicit', crafted: true, unscalable: true }),
      expect.objectContaining({ bucket: 'explicit', crafted: true, unscalable: true }),
    ]);
    const reimpCleanModDup = Object.values(importBuildFromCode(encodeBuildToPobCode(
      allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...mergedCleanModDup, id: 'uh-clean-mod-dup' }, tree),
    )).build.items)[0]!;
    expect(reimpCleanModDup.modLines?.filter(m => m.line.includes('+13 to Intelligence'))).toEqual([
      expect.objectContaining({ bucket: 'explicit', crafted: true, unscalable: true }),
      expect.objectContaining({ bucket: 'explicit', crafted: true, unscalable: true }),
    ]);

    // Case 10: Sparse modLines containing only an inactive variant record MUST NEVER leak its
    // desecrated flag onto the active same-text grant (in either row order)
    for (const [label, explicitsOrder] of [
      [
        'inactive-before-active',
        [
          'Glorifying the defilement of 100 souls in tribute to Amanamu',
          'Passives in radius are Conquered by the Abyssals',
          '{variant:3}{desecrated}Conquered Notable Passive Skills also grant +13 to Intelligence',
          '{variant:2}{crafted}{unscalable}Conquered Notable Passive Skills also grant +13 to Intelligence',
        ],
      ],
      [
        'active-before-inactive',
        [
          'Glorifying the defilement of 100 souls in tribute to Amanamu',
          'Passives in radius are Conquered by the Abyssals',
          '{variant:2}{crafted}{unscalable}Conquered Notable Passive Skills also grant +13 to Intelligence',
          '{variant:3}{desecrated}Conquered Notable Passive Skills also grant +13 to Intelligence',
        ],
      ],
    ] as const) {
      const sparseSource: Item = {
        id: 'uh-sparse-prov', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
        slotType: 'Any', quality: 0, implicits: [], selectedVariant: 2,
        explicits: [...explicitsOrder],
        modLines: [
          { line: 'Glorifying the defilement of 100 souls in tribute to Amanamu', bucket: 'explicit' },
          { line: 'Passives in radius are Conquered by the Abyssals', bucket: 'explicit' },
          { line: '{variant:3}Conquered Notable Passive Skills also grant +13 to Intelligence', bucket: 'explicit', desecrated: true },
        ],
        rawText: [
          'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Limited to: 1 Historic', 'Selected Variant: 2',
          ...explicitsOrder,
        ].join('\n'),
      };
      const mergedSparse = mergePoe2WorkshopItemWithSource(built101Plain, sparseSource, { edited: true, tree });
      const savedMod = mergedSparse.modLines?.find(m => m.line.includes('+13 to Intelligence'));
      expect(savedMod, label).toMatchObject({ bucket: 'explicit', crafted: true, unscalable: true });
      expect(savedMod?.desecrated, label).toBeUndefined();
      expect(mergedSparse.rawText, label).toMatch(/\{variant:2\}\{crafted\}\{unscalable\}[^\n]*\+13 to Intelligence/);
      expect(mergedSparse.rawText, label).not.toMatch(/\{variant:2\}[^\n]*\{desecrated\}[^\n]*\+13 to Intelligence/);
      expect(mergedSparse.rawText, label).toMatch(/\{variant:3\}\{desecrated\}[^\n]*\+13 to Intelligence/);
      const reimpSparse = Object.values(importBuildFromCode(encodeBuildToPobCode(
        allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...mergedSparse, id: 'uh-sparse-prov' }, tree),
      )).build.items)[0]!;
      const reimpMod = reimpSparse.modLines?.find(m => m.line.includes('+13 to Intelligence'));
      expect(reimpMod, label).toMatchObject({ bucket: 'explicit', crafted: true, unscalable: true });
      expect(reimpMod?.desecrated, label).toBeUndefined();
    }

    // Case 11: Two active same-text grants with mixed provenance — both tagged-second AND
    // normalized-second variants (plus sparse conflicting single record) preserve independent
    // crafted vs unscalable flags without swapping through Workshop save & XML import
    for (const [label, secondExplicit, secondModLine, secondRaw, includeFirstMod] of [
      [
        'tagged-second',
        '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
        '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence',
        '{variant:2}{unscalable}Conquered Notable Passive Skills also grant +13 to Intelligence',
        true,
      ],
      [
        'normalized-second',
        'Conquered Notable Passive Skills also grant +13 to Intelligence',
        'Conquered Notable Passive Skills also grant +13 to Intelligence',
        '{unscalable}Conquered Notable Passive Skills also grant +13 to Intelligence',
        true,
      ],
      [
        'sparse-normalized-second',
        'Conquered Notable Passive Skills also grant +13 to Intelligence',
        'Conquered Notable Passive Skills also grant +13 to Intelligence',
        '{unscalable}Conquered Notable Passive Skills also grant +13 to Intelligence',
        false,
      ],
    ] as const) {
      const mixedActiveProv: Item = {
        id: 'uh-mixed-active-prov', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
        slotType: 'Any', quality: 0, implicits: [], selectedVariant: 2,
        explicits: [
          'Glorifying the defilement of 100 souls in tribute to Amanamu',
          'Passives in radius are Conquered by the Abyssals',
          '{variant:3}{desecrated}Conquered Notable Passive Skills also grant +13 to Intelligence',
          '{variant:2}{crafted}Conquered Notable Passive Skills also grant +13 to Intelligence',
          secondExplicit,
        ],
        modLines: [
          { line: 'Glorifying the defilement of 100 souls in tribute to Amanamu', bucket: 'explicit' },
          { line: 'Passives in radius are Conquered by the Abyssals', bucket: 'explicit' },
          { line: '{variant:3}{desecrated}Conquered Notable Passive Skills also grant +13 to Intelligence', bucket: 'explicit', desecrated: true },
          ...(includeFirstMod
            ? [{ line: 'Conquered Notable Passive Skills also grant +13 to Intelligence', bucket: 'explicit' as const, crafted: true }]
            : []),
          { line: secondModLine, bucket: 'explicit', unscalable: true },
        ],
        rawText: [
          'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Limited to: 1 Historic', 'Selected Variant: 2',
          'Glorifying the defilement of 100 souls in tribute to Amanamu',
          'Passives in radius are Conquered by the Abyssals',
          '{variant:3}{desecrated}Conquered Notable Passive Skills also grant +13 to Intelligence',
          '{variant:2}{crafted}Conquered Notable Passive Skills also grant +13 to Intelligence',
          secondRaw,
        ].join('\n'),
      };
      const mergedMixedActive = mergePoe2WorkshopItemWithSource(built101Plain, mixedActiveProv, { edited: true, tree });
      const savedMixedMods = mergedMixedActive.modLines?.filter(m => m.line.includes('+13 to Intelligence')) ?? [];
      expect(savedMixedMods, label).toHaveLength(2);
      expect(savedMixedMods[0], label).toMatchObject({ bucket: 'explicit', crafted: true });
      expect(savedMixedMods[0]?.unscalable, label).toBeUndefined();
      expect(savedMixedMods[0]?.desecrated, label).toBeUndefined();
      expect(savedMixedMods[1], label).toMatchObject({ bucket: 'explicit', unscalable: true });
      expect(savedMixedMods[1]?.crafted, label).toBeUndefined();
      expect(savedMixedMods[1]?.desecrated, label).toBeUndefined();
      const reimpMixedActive = Object.values(importBuildFromCode(encodeBuildToPobCode(
        allocateAndSocketJewelInBuild(starter(), first.nodeId, { ...mergedMixedActive, id: 'uh-mixed-active-prov' }, tree),
      )).build.items)[0]!;
      const reimpMixedMods = reimpMixedActive.modLines?.filter(m => m.line.includes('+13 to Intelligence')) ?? [];
      expect(reimpMixedMods, label).toHaveLength(2);
      expect(reimpMixedMods[0], label).toMatchObject({ bucket: 'explicit', crafted: true });
      expect(reimpMixedMods[0]?.unscalable, label).toBeUndefined();
      expect(reimpMixedMods[1], label).toMatchObject({ bucket: 'explicit', unscalable: true });
      expect(reimpMixedMods[1]?.crafted, label).toBeUndefined();
    }

    // Selector-bound subset record keeps priority over normalized exact match, and resolved active row matches active tagged record
    const subsetPriorityItem: Item = {
      id: 'uh-subset-prio', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
      slotType: 'Any', quality: 0, implicits: [], selectedVariant: 2,
      explicits: [
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{variant:2}{crafted}Conquered Notable Passive Skills also grant +13 to Intelligence',
        'Conquered Notable Passive Skills also grant +13 to Intelligence',
      ],
      modLines: [
        { line: 'Glorifying the defilement of 100 souls in tribute to Amanamu', bucket: 'explicit' },
        { line: 'Passives in radius are Conquered by the Abyssals', bucket: 'explicit' },
        { line: '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence', bucket: 'explicit', crafted: true, unscalable: true },
        { line: 'Conquered Notable Passive Skills also grant +13 to Intelligence', bucket: 'explicit', crafted: true },
      ],
      rawText: [
        'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Limited to: 1 Historic', 'Selected Variant: 2',
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{variant:2}{crafted}{unscalable}Conquered Notable Passive Skills also grant +13 to Intelligence',
        '{crafted}Conquered Notable Passive Skills also grant +13 to Intelligence',
      ].join('\n'),
    };
    const mergedSubPrio = mergePoe2WorkshopItemWithSource(built101Plain, subsetPriorityItem, { edited: true, tree });
    const subPrioMods = mergedSubPrio.modLines?.filter(m => m.line.includes('+13 to Intelligence')) ?? [];
    expect(subPrioMods).toHaveLength(2);
    expect(subPrioMods[0]).toMatchObject({ crafted: true, unscalable: true });
    expect(subPrioMods[1]).toMatchObject({ crafted: true });
    expect(subPrioMods[1]?.unscalable).toBeUndefined();

    const resolvedSelItem: Item = {
      id: 'uh-resolved-sel', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE',
      slotType: 'Any', quality: 0, implicits: [], selectedVariant: 2,
      explicits: [
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{crafted}Conquered Notable Passive Skills also grant +13 to Intelligence',
      ],
      modLines: [
        { line: 'Glorifying the defilement of 100 souls in tribute to Amanamu', bucket: 'explicit' },
        { line: 'Passives in radius are Conquered by the Abyssals', bucket: 'explicit' },
        { line: '{variant:3}Conquered Notable Passive Skills also grant +13 to Intelligence', bucket: 'explicit', desecrated: true },
        { line: '{variant:2}Conquered Notable Passive Skills also grant +13 to Intelligence', bucket: 'explicit', crafted: true, unscalable: true },
      ],
      rawText: [
        'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Limited to: 1 Historic', 'Selected Variant: 2',
        'Glorifying the defilement of 100 souls in tribute to Amanamu',
        'Passives in radius are Conquered by the Abyssals',
        '{crafted}{unscalable}Conquered Notable Passive Skills also grant +13 to Intelligence',
      ].join('\n'),
    };
    const mergedResSel = mergePoe2WorkshopItemWithSource(built101Plain, resolvedSelItem, { edited: true, tree });
    const resSelMod = mergedResSel.modLines?.find(m => m.line.includes('+13 to Intelligence'));
    expect(resSelMod).toMatchObject({ crafted: true, unscalable: true });
    expect(resSelMod?.desecrated).toBeUndefined();
  });

  it('aligns countEquippedPoe2AffinityTagItems and workshop breakdown with calc for untagged and mixed-tag equipment', () => {
    hooks.slots = [];
    clearJewelWorkshopSession();
    locale = 'en';
    const socket = first.nodeId;
    for (const withTaggedLife of [false, true]) {
      hooks.slots = [];
      build = starter();
      build.tree.allocatedNodeIds = [socket];
      const ring = parseItemText([
        'Rarity: RARE',
        'Legacy Ring',
        'Gold Ring',
        'Implicits: 0',
        '+12% to Fire Resistance',
        ...(withTaggedLife ? ['{tags:life}+20 to maximum Life'] : []),
      ].join('\n'), 'legacy_ring', 'poe2')!;
      build.items = { [ring.id]: ring };
      build.equipped = { 'Ring 1': ring.id };

      const counts = countEquippedPoe2AffinityTagItems(build);
      expect(counts.fire).toBe(1);
      expect(counts.resistance).toBe(1);
      expect(counts.life ?? 0).toBe(withTaggedLife ? 1 : 0);

      render(socket).change('kind', "Pale Sovereign's Demand");
      render(socket).change('affinity-lesser', 'Lesser Molten Affinity');
      const view = render(socket);
      const breakdown = view.byId('affinity-breakdown');
      const rows = elements(breakdown).filter(el => el.props['data-active'] !== undefined);
      expect(rows[0]?.props['data-active']).toBe(true);
      expect(rows[1]?.props['data-active']).toBe(false);
    }

    // Semantically unlocked Prospero's Coin (via nodeOverrides without PROSPEROS_BLADE_NODE_ID) matches calc count 2
    hooks.slots = [];
    build = starter();
    build.tree.allocatedNodeIds = [socket];
    build.tree.nodeOverrides = { [socket]: { stats: ["You can equip up to 2 Prospero's Coins"] } };
    const fireRing = parseItemText('Rarity: RARE\nFire Band\nGold Ring\nImplicits: 0\n{tags:fire}+12% to Fire Resistance', 'fire_ring', 'poe2')!;
    const fireCoin = parseItemText('Rarity: UNIQUE\nCoin\nProspero\'s Coin\nImplicits: 0\n{tags:fire}+10% to Fire Resistance', 'fire_coin', 'poe2')!;
    build.items = { [fireRing.id]: fireRing, [fireCoin.id]: fireCoin };
    build.equipped = { 'Ring 1': fireRing.id, "Prospero's Coin 1": fireCoin.id };
    expect(countEquippedPoe2AffinityTagItems(build).fire).toBe(2);
    render(socket).change('kind', "Pale Sovereign's Demand");
    render(socket).change('affinity-lesser', 'Lesser Molten Affinity');
    const coinRows = elements(render(socket).byId('affinity-breakdown')).filter(el => el.props['data-active'] !== undefined);
    expect(coinRows[0]?.props['data-active']).toBe(true);
    expect(coinRows[1]?.props['data-active']).toBe(true);

    // Retired Expert Dualstring Bow disables incompatible off-hand shield (focus/shield) identically in calc and UI (fire count 1)
    hooks.slots = [];
    build = starter();
    build.tree.allocatedNodeIds = [socket];
    const retiredBow = parseItemText('Rarity: RARE\nLegacy Bow\nExpert Dualstring Bow\nImplicits: 0\n{tags:fire}Adds 10 to 20 Fire Damage', 'retired_bow', 'poe2')!;
    const disabledShield = parseItemText('Rarity: RARE\nOff Shield\nHardwood Targe\nImplicits: 0\n{tags:fire}+15% to Fire Resistance', 'disabled_shield', 'poe2')!;
    const backupRing = parseItemText('Rarity: RARE\nBackup Ring\nGold Ring\nImplicits: 0\n{tags:fire}+12% to Fire Resistance', 'backup_ring', 'poe2')!;
    build.items = { [retiredBow.id]: retiredBow, [disabledShield.id]: disabledShield, [backupRing.id]: backupRing };
    build.equipped = { 'Weapon 1': retiredBow.id, 'Weapon 2': disabledShield.id, 'Ring 1': backupRing.id };
    expect(countEquippedPoe2AffinityTagItems(build).fire).toBe(1);
    render(socket).change('kind', "Pale Sovereign's Demand");
    render(socket).change('affinity-lesser', 'Lesser Molten Affinity');
    const retiredRows = elements(render(socket).byId('affinity-breakdown')).filter(el => el.props['data-active'] !== undefined);
    expect(retiredRows[0]?.props['data-active']).toBe(true);
    expect(retiredRows[1]?.props['data-active']).toBe(false);

    // Imported compound {tags:life}{tags:attack} prefix preserves attack tag and lights Lesser Assault tier 1,
    // including persisted localStorage draft JSON items parsed before multi-tag extraction (stale modLines=['life'])
    for (const persistedLegacyDraft of [false, true]) {
      hooks.slots = [];
      build = starter();
      build.tree.allocatedNodeIds = [socket];
      const parsedRing = parseItemText('Rarity: RARE\nCompound Band\nGold Ring\nImplicits: 0\n{tags:life}{tags:attack}+20 to maximum Life', 'compound_ring', 'poe2')!;
      const compoundRing: Item = persistedLegacyDraft
        ? JSON.parse(JSON.stringify({
            ...parsedRing,
            modLines: [{ bucket: 'explicit', line: '+20 to maximum Life', modTags: ['life'] }],
          }))
        : parsedRing;
      build.items = { [compoundRing.id]: compoundRing };
      build.equipped = { 'Ring 1': compoundRing.id };
      expect(countEquippedPoe2AffinityTagItems(build)).toMatchObject({ life: 1, attack: 1 });
      render(socket).change('kind', "Pale Sovereign's Demand");
      render(socket).change('affinity-lesser', 'Lesser Assault Affinity');
      const assaultRows = elements(render(socket).byId('affinity-breakdown')).filter(el => el.props['data-active'] !== undefined);
      expect(assaultRows[0]?.props['data-active']).toBe(true);
    }
  });
});

import fs from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { GemDefinition, Item, PassiveNode, PassiveTreeData } from '@webpob/core';
import {
  registerBaseItems, registerCraftMods, registerLocaleOverlay, registerPoe2MetadataIndex, registerTreeData,
  registerUniques, resolveCharacterDefaultEnemyConfig, setLatestTreeVersion, setRegisteredGems, type CompactUniquesPayload,
} from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';
import { exportBuildToPoe2BuildPlanner } from './poe2BuildPlanner.js';
import {
  MaxrollPlannerImportError, extractMaxrollPoe2PlannerId, fetchMaxrollPoe2PlannerBuild,
  isMaxrollPoe2PlannerUrl, parseMaxrollPoe2Planner, resolveMaxrollPoe2TreeVersion,
  type MaxrollPoe2PlannerData, type MaxrollPoe2PlannerResponse,
} from './maxrollPlannerImporter.js';

const node = (id: number, name: string, extra: Partial<PassiveNode> = {}): PassiveNode => ({
  id, name: { en: name, zh: name }, kind: 'small', x: id, y: 0, adjacent: [], stats: [], ...extra,
});
const tree: PassiveTreeData = {
  game: 'poe2', version: '1_0', isOfficialFull: true, classStartNodeIds: { Duelist: 100, Warrior: 101 },
  nodes: {
    100: node(100, 'Duelist', { kind: 'start', classStartId: 'Duelist' }),
    101: node(101, 'Warrior', { kind: 'start', classStartId: 'Warrior' }),
    110: node(110, 'Attribute', { stats: ['+5 to any Attribute'] }),
    111: node(111, 'Attack Damage', { stats: ['10% increased Attack Damage'] }),
    112: node(112, 'Attribute'),
    113: node(113, 'Travel', { stats: ['+5 to any Attribute'] }),
    114: node(114, 'Unallocated Attribute', { stats: ['+5 to any Attribute'] }),
    120: node(120, 'Jewel Socket', { kind: 'jewel' }),
    200: node(200, 'Knight', { kind: 'start', ascendancyId: 'Knight' }),
    201: node(201, 'Knight Power', { ascendancyId: 'Knight', stats: ['10% increased Attack Damage'] }),
    202: node(202, 'Knight Defence', { ascendancyId: 'Knight', stats: ['10% increased Armour'] }),
    203: node(203, 'Esteemed Mentor', { ascendancyId: 'Knight', stats: ['Grants Skill: Summon Squire'] }),
  },
};

function gem(id: string, name: string, altIds: string[], extra: Partial<GemDefinition> = {}): GemDefinition {
  return {
    id, name: { en: name, zh: name }, altIds, game: 'poe2', category: 'active', color: 'red',
    tags: ['Attack'], modFlags: 0, keywordFlags: 0, stats: [], qualityStats: [], ...extra,
  };
}

const readCatalog = (file: string) =>
  JSON.parse(fs.readFileSync(new URL(`../../../../apps/web/public/data/poe2-${file}.json`, import.meta.url), 'utf8'));

beforeAll(() => {
  registerTreeData(tree);
  setLatestTreeVersion('poe2', '1_0');
  setRegisteredGems('poe2', [
    gem('poe2_bloodiedblade', 'Bloodied Blade', ['Metadata/Items/Gems/SkillGemBloodiedBlade']),
    gem('poe2_cyclone', 'Cyclone', ['SkillGemCyclone']),
    gem('poe2_parry', 'Parry', []),
    gem('poe2_swordslash', 'Sword Slash', ['SkillGemPlayerDefault1HSword']),
    gem('poe2_summonsquire', 'Summon Squire', ['SkillGemAscendancySquireCompanion'], { tags: ['companion', 'minion', 'persistent'] }),
    gem('poe2_support', 'Martial Tempo', ['Metadata/Items/Gem/SupportGemMartialTempo'], { category: 'support' }),
    gem('poe2_herald', 'Herald of Ash', ['SkillGemHeraldOfAsh'], { isAuraOrBuff: true }),
  ]);
  registerBaseItems({ game: 'poe2', count: 3, bases: {
    Claymore: { w: [10, 20, 1.2, 5, 'Sword', 1] },
    'Iron Cuirass': { a: [50, 0, 0, 0] },
    Ruby: {},
  } });
  registerLocaleOverlay('poe2', 'zh-TW', readCatalog('i18n-zh-TW'));
  const catalog: CompactUniquesPayload = readCatalog('uniques');
  registerUniques({ game: 'poe2', count: catalog.count + 1, uniques: [
    ...catalog.uniques,
    { en: 'Example Blade', zh: '示例之刃', b: 'Claymore', s: 'Weapon 1', e: ['20% increased Physical Damage'] },
  ] });
});

const resolvers = {
  resolveBaseName: (path: string): string | undefined => ({
    'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword3': 'Claymore',
    'Metadata/Items/Armours/BodyArmours/ExampleBody': 'Iron Cuirass',
    'Metadata/Items/Jewels/ExampleRuby': 'Ruby',
    'Metadata/Items/SoulCores/RuneCold': 'Glacial Rune',
    'Metadata/Items/SoulCores/RuneLightning': 'Storm Rune',
  } as Record<string, string>)[path],
};

/** Synthetic Act 1/2 fixture retaining the public planner's profile/variant structure. */
function planner(): MaxrollPoe2PlannerResponse {
  const data: MaxrollPoe2PlannerData = {
    activeProfile: 1,
    profiles: [{
      id: 'act1', name: 'Act 1', class: 'StrDexFour', ascendancy: 'Duelist2', level: 15,
      equipment: { variants: [{ name: 'Starter', items: { Weapon: 1, Weapon2: 2, BodyArmour: 3 } }] },
      skills: { steps: [{ name: 'First skills', skills: [{ gems: [
        { id: 'Metadata/Items/Gems/SkillGemBloodiedBlade', level: 3 },
      ] }] }] },
      passives: { variants: [{ history: [110, 111], attributes: { 110: 0, 111: 2, 114: 1 } }] },
    }, {
      id: 'act2', name: 'Act 2', class: 'StrDexFour', ascendancy: 'Duelist2', level: 30,
      equipment: { active: 1, variants: [
        { name: 'Old gear', items: { Weapon: 1 } },
        { name: 'Current gear', items: { Weapon: 1, Weapon2: 2, Weapon3: 1, BodyArmour: 3 } },
      ] },
      skills: { active: 1, steps: [
        { name: 'Early skills', skills: [{ gems: [{ id: 'Metadata/Items/Gem/SkillGemCyclone' }] }] },
        { name: 'Linked skills', skills: [
          { name: 'Herald', gems: [{ id: 'Metadata/Items/Gems/SkillGemHeraldOfAsh' }] },
          { name: 'Parry', gems: [{ id: 'Metadata/Items/Gem/SkillGemParrySword' }] },
          { name: 'Blade', gems: [
            { id: 'Metadata/Items/Gems/SkillGemPlayerDefaultSword' },
            { id: 'metadata/items/gems/skillgembloodiedblade', level: 8, quality: 5, corrupted: true },
            { id: 'Metadata/Items/Gems/SupportGemMartialTempo', level: 2, enabled: true },
          ] },
          { name: 'Disabled', enabled: false, gems: [{ id: 'Metadata/Items/Gem/SkillGemCyclone', enabled: false }] },
        ] },
      ] },
      passives: { active: 1, variants: [
        { name: 'Early tree', history: [110, 111] },
        { name: 'Current tree', history: [100, 111, 110, 201, 112, 200, 113, 120, 202, 99999],
          attributes: { 110: 0, 111: 2, 112: 1, 113: 2, 114: 1, 99999: 0 },
          weaponSet1: [112], specialisations: { set2: [113], set3: [111] }, jewels: { 120: 4 },
          masteries: { 201: 'knight-effect', 114: 'stale' } },
      ] },
    }],
    items: {
      1: { base: 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword3',
        name: 'Synthetic Sword', rarity: 'rare', quality: 10,
        sockets: ['Metadata/Items/SoulCores/RuneCold', 'Metadata/Items/SoulCores/RuneLightning'],
        properties: { physicalMin: 25, physicalMax: 50, critChance: 6, attacksPerSecond: 1.5 },
        stats: {
          implicit: { additional_strength: 4 }, explicit: { base_maximum_life: 20 },
          rune: { 'base_cold_damage_resistance_%': 12 }, enchant: { additional_dexterity: 3 },
          crafted: { base_maximum_mana: 5 }, fractured: { additional_intelligence: 2 },
        } },
      2: { name: '示例之刃', unique: 'Example Blade', rarity: 'unique', corrupted: true,
        base: 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword3' },
      3: { base: 'Metadata/Items/Armours/BodyArmours/ExampleBody', quality: 20,
        properties: { armour: 100, evasion: 5, energyShield: 3, block: 10 } },
      4: { base: 'Metadata/Items/Jewels/ExampleRuby', rarity: 'magic', stats: { explicit: { additional_strength: 5 } } },
    },
  };
  return { id: 'fjeurk08', name: 'Synthetic Knight Planner', game: 'poe2', data: JSON.stringify(data) };
}

describe('Maxroll PoE 2 planner URLs', () => {
  it.each([
    'https://maxroll.gg/poe2/planner/fjeurk08',
    'https://www.maxroll.gg/poe2/planner/fjeurk08/?foo=bar#profile',
    'HTTPS://MAXROLL.GG/POE2/PLANNER/fjeurk08',
    'https://planners.maxroll.gg/profiles/poe2/fjeurk08/?foo=bar#profile',
  ])('extracts the ID from %s', url => {
    expect(extractMaxrollPoe2PlannerId(url)).toBe('fjeurk08');
    expect(isMaxrollPoe2PlannerUrl(url)).toBe(true);
  });
  it.each([
    'https://maxroll.gg/poe2/pob/fjeurk08', 'http://maxroll.gg/poe2/planner/fjeurk08',
    'https://maxroll.gg/poe2/planner/community-builds', 'https://maxroll.gg/poe2/planner/community',
    'https://maxroll.gg/poe2/planner/new', 'https://maxroll.gg/poe2/planner/create',
    'https://maxroll.gg/poe2/planner/my-builds', 'https://maxroll.gg/poe2/planner/guides',
    'https://maxroll.gg/poe2/planner/pob', 'https://maxroll.gg/poe2/planner/abc',
    `https://maxroll.gg/poe2/planner/${'a'.repeat(65)}`, 'https://maxroll.gg/poe2/planner/abc%2Fdef',
    'https://example.test/poe2/planner/fjeurk08', 'https://maxroll.gg.example.test/poe2/planner/fjeurk08',
    'https://maxroll.gg/poe2/planner/fjeurk08/extra', 'not a URL', 'fjeurk08',
    'https://user:password@maxroll.gg/poe2/planner/fjeurk08',
  ])('rejects %s', url => {
    expect(extractMaxrollPoe2PlannerId(url)).toBeNull();
    expect(isMaxrollPoe2PlannerUrl(url)).toBe(false);
  });
});

describe('Maxroll PoE 2 planner conversion', () => {
  it('preserves skill group weapon sets through PoB XML, including set 3 and unbound skills', () => {
    const bindings = [{ weaponSet: 1 }, { weaponSet: 2 }, { weaponSet: 3 }, { weaponSets: [1, 3] }, {}];
    const skills = bindings.map(binding => ({ ...binding, gems: [{ id: 'SkillGemCyclone' }] }));
    const build = parseMaxrollPoe2Planner({ profiles: [{ skills: { steps: [{ skills }] } }] });
    const expected = [[1], [2], [3], [1, 3], [1, 2, 3]];
    expect(build.skills.map(group => group.weaponSets)).toEqual(expected);
    expect(xmlToBuild(buildToPobXml(build)).skills.map(group => group.weaponSets)).toEqual(expected);
  });

  it('normalizes lists and masks and defaults malformed or absent bindings to all sets', () => {
    const values = [[3, 1, 3], '2', ' 3, 2 ', 4, 5, '6', '0b011', null, 0, [], 8, -1, 1.5, '2x', '0b000'];
    const skills = values.map(weaponSet => ({ weaponSet, gems: [{ id: 'SkillGemCyclone' }] }));
    const build = parseMaxrollPoe2Planner({ profiles: [{ skills: { steps: [{ skills }] } }] });
    const sets = build.skills.map(group => group.weaponSets);
    expect(sets.slice(0, 7)).toEqual([[1, 3], [2], [2, 3], [3], [1, 3], [2, 3], [1, 2]]);
    for (const binding of sets.slice(7)) expect(binding).toEqual([1, 2, 3]);
  });

  it('preserves profiles, variants, allocation order and valid attribute choices', () => {
    const build = parseMaxrollPoe2Planner(planner(), { resolvers });
    expect(build).toMatchObject({ game: 'poe2', classId: 'Duelist', ascendancyId: 'Knight', level: 30,
      activeTreeSpecIndex: 2, activeItemSetIndex: 2, activeSkillSetIndex: 2 });
    expect(build.treeSpecs).toHaveLength(3);
    expect(build.itemSets).toHaveLength(3);
    expect(build.skillSets).toHaveLength(3);
    expect(build.tree).toEqual(build.treeSpecs![2]);
    expect(build.tree.allocatedNodeIds).toEqual([100, 110, 201, 200, 120, 202]);
    expect(build.tree.allocationOrder).toEqual([111, 110, 112, 113, 120]);
    expect(build.tree.ascendancyAllocationOrder).toEqual([201, 202]);
    expect(build.tree.attributeOverrides).toEqual({ 110: 'str', 112: 'dex', 113: 'int' });
    expect(build.tree.weaponSet1NodeIds).toEqual([112]);
    expect(build.tree.weaponSet2NodeIds).toEqual([113]);
    expect(build.tree.weaponSet3NodeIds).toEqual([111]);
    expect(build.tree.masteryEffects).toEqual({ 201: 'knight-effect' });
    expect(build.items[build.tree.socketedJewels![120]!]?.baseName).toBe('Ruby');
    expect(build.notes).toContain('Synthetic Knight Planner');
    expect(build.notes).toContain('Planner ID: fjeurk08');
    expect(build.notes).toContain('Act 1');
    expect(build.notes).toContain('Act 2 (active)');
  });

  it('seeds missing class and ascendancy starts without adding them to allocation order', () => {
    const build = parseMaxrollPoe2Planner({ profiles: [{ class: 'StrDexFour', ascendancy: 'Duelist2',
      passives: { variants: [{ history: [110, 201] }] } }] });
    expect(build.tree.allocatedNodeIds).toEqual([110, 201, 100, 200]);
    expect(build.tree.allocationOrder).toEqual([110]);
    expect(build.tree.ascendancyAllocationOrder).toEqual([201]);
  });

  it('maps equipment, unique names, base stats, final properties and modifier sections', () => {
    const build = parseMaxrollPoe2Planner(planner(), { resolvers });
    const weapon = build.items[build.equipped['Weapon 1']!]! as Item & { runeMods: string[]; enchantMods: string[]; craftedMods: string[]; fracturedMods: string[] };
    expect(weapon.baseName).toBe('Claymore');
    expect(weapon.weaponStats).toEqual({ physicalMin: 25, physicalMax: 50, critChance: 6,
      attacksPerSecond: 1.5, weaponType: 'Sword', twoHanded: true });
    expect(weapon.runes).toEqual(['Glacial Rune', 'Storm Rune']);
    expect(weapon.runeMods).toEqual(['+12% to Cold Resistance']);
    expect(weapon.socketCount).toBe(2);
    expect(weapon.filledSocketCount).toBe(2);
    expect(weapon.enchantMods).toEqual(['+3 to Dexterity']);
    expect(weapon.craftedMods).toEqual(['+5 to maximum Mana']);
    expect(weapon.fracturedMods).toEqual(['+2 to Intelligence']);
    expect(weapon.implicits).toContain('+12% to Cold Resistance');
    expect(weapon.explicits).toContain('+5 to maximum Mana');
    expect(weapon.rawText).toContain('{rune}+12% to Cold Resistance');
    expect(weapon.rawText).toContain('{enchant}+3 to Dexterity');
    expect(weapon.rawText).toContain('{crafted}+5 to maximum Mana');
    expect(weapon.rawText).toContain('{fractured}+2 to Intelligence');
    expect(weapon.modLines).toContainEqual({ line: '+12% to Cold Resistance', bucket: 'rune' });
    expect(weapon.modLines).toContainEqual({ line: '+3 to Dexterity', bucket: 'enchant' });
    expect(weapon.modLines).toContainEqual({ line: '+5 to maximum Mana', bucket: 'explicit', crafted: true });
    expect(weapon.modLines).toContainEqual({ line: '+2 to Intelligence', bucket: 'explicit', fractured: true });
    expect(build.items[build.equipped['Weapon 1 Swap']!]).toMatchObject({ name: 'Example Blade', rarity: 'UNIQUE', corrupted: true,
      weaponStats: { physicalMin: 10, physicalMax: 20 } });
    expect(build.equipped['Weapon 1 Set 3']).toBe(build.equipped['Weapon 1']);
    expect(build.items[build.equipped['Body Armour']!]?.armourStats).toEqual({ armour: 100, evasion: 5, energyShield: 3, blockChance: 10, ward: undefined });
  });

  it('matches gem full paths, tails, case and parry aliases and selects the linked damage skill', () => {
    const build = parseMaxrollPoe2Planner(planner());
    expect(build.skills).toHaveLength(4);
    const main = build.skills.find(group => group.id === build.mainSkillGroupId)!;
    expect(main.label).toBe('Blade');
    expect(main.gems).toMatchObject([
      { gemId: 'poe2_bloodiedblade', level: 8, quality: 5, corrupted: true },
      { gemId: 'poe2_support', level: 2, enabled: true },
    ]);
    expect(build.skills[1]!.gems[0]!.gemId).toBe('poe2_parry');
    expect(build.skills[3]!.enabled).toBe(false);
    expect(build.skills[3]!.gems[0]!.enabled).toBe(false);
    expect(build.skillSets![1]!.skills[0]!.gems[0]!.gemId).toBe('poe2_cyclone');
  });

  it('leaves quality and local stat scaling to the engine when final properties are absent', () => {
    const build = parseMaxrollPoe2Planner({ profiles: [{ equipment: { variants: [{ items: { Weapon: 1 } }] } }],
      items: { 1: { base: 'Claymore', quality: 20, properties: {}, stats: { explicit: { 'local_physical_damage_+%': 45 } } } } });
    expect(build.items[build.equipped['Weapon 1']!]).toMatchObject({ quality: 20, localStatsPrecomputed: false,
      weaponStats: { physicalMin: 10, physicalMax: 20 }, explicits: ['45% increased Physical Damage'] });
  });

  it('maps every supported equipment slot and ignores missing item references', () => {
    const slots = {
      Weapon: 'Weapon 1', Offhand: 'Weapon 2', Weapon2: 'Weapon 1 Swap', Offhand2: 'Weapon 2 Swap',
      Weapon3: 'Weapon 1 Set 3', Offhand3: 'Weapon 2 Set 3', BodyArmour: 'Body Armour', Helm: 'Helmet',
      Gloves: 'Gloves', Boots: 'Boots', Amulet: 'Amulet', Ring: 'Ring 1', Ring2: 'Ring 2', Belt: 'Belt',
      Flask1: 'Flask 1', Flask2: 'Flask 2', Charm1: 'Charm 1', Charm2: 'Charm 2', Charm3: 'Charm 3',
    };
    const build = parseMaxrollPoe2Planner({ items: { 1: { base: 'Example Base' } }, profiles: [{
      equipment: { variants: [{ items: { ...Object.fromEntries(Object.keys(slots).map(slot => [slot, 1])), Unknown: 1 } }] },
    }] });
    expect(Object.keys(build.equipped).sort()).toEqual(Object.values(slots).sort());
    const missing = parseMaxrollPoe2Planner({ profiles: [{ equipment: { variants: [{ items: { Helm: 'missing' } }] } }] });
    expect(missing.equipped).toEqual({});
  });

  it('clamps active profiles and variants and uses campaign or endgame enemy defaults', () => {
    for (const profileIndex of [-1, 0, 1, 99, Number.NaN]) {
      const build = parseMaxrollPoe2Planner(planner(), { profileIndex });
      expect(build.level).toBe(profileIndex === 1 || profileIndex === 99 ? 30 : 15);
      expect(build.config).toMatchObject(resolveCharacterDefaultEnemyConfig('poe2', build.level));
    }
    const endgame = parseMaxrollPoe2Planner({ profiles: [{ class: 'Duelist', level: 90, passives: { active: 99, variants: [{}] } }] });
    expect(endgame.activeTreeSpecIndex).toBe(0);
    expect(endgame.config).toMatchObject(resolveCharacterDefaultEnemyConfig('poe2', 90));
    expect(endgame.config.enemyIsBoss).toBe('Guardian');
    expect(parseMaxrollPoe2Planner(planner()).config.enemyIsBoss).toBe('None');
  });

  it.each([
    ['StrFourb', 'Warrior'], ['IntFourb', 'Sorceress'], ['DexFourb', 'Huntress'], ['StrDexFourb', 'Mercenary'],
    ['DexIntFourb', 'Monk'], ['StrIntFourb', 'Druid'], ['IntFour', 'Witch'], ['DexFour', 'Ranger'],
    ['StrDexFour', 'Duelist'], ['DexIntFour', 'Shadow'], ['StrFour', 'Marauder'], ['StrIntFour', 'Templar'],
    ['sOrCeReSs', 'Sorceress'],
  ])('maps class %s to %s', (rawClass, classId) => {
    expect(parseMaxrollPoe2Planner({ profiles: [{ class: rawClass }] }).classId).toBe(classId);
  });

  it.each([
    ['Warrior1', 'Warrior', 'Titan'], ['Warrior2', 'Warrior', 'Warbringer'], ['Warrior3', 'Warrior', 'Smith of Kitava'],
    ['Ranger1', 'Ranger', 'Deadeye'], ['Ranger3', 'Ranger', 'Pathfinder'],
    ['Huntress1', 'Huntress', 'Amazon'], ['Huntress2', 'Huntress', 'Spirit Walker'], ['Huntress3', 'Huntress', 'Ritualist'],
    ['Witch1', 'Witch', 'Infernalist'], ['Witch2', 'Witch', 'Blood Mage'], ['Witch3', 'Witch', 'Lich'], ['Witch3b', 'Witch', 'Abyssal Lich'],
    ['Sorceress1', 'Sorceress', 'Stormweaver'], ['Sorceress2', 'Sorceress', 'Chronomancer'], ['Sorceress3', 'Sorceress', 'Disciple of Varashta'],
    ['Duelist1', 'Duelist', 'Master at Arms'], ['Duelist2', 'Duelist', 'Knight'],
    ['Mercenary1', 'Mercenary', 'Tactician'], ['Mercenary2', 'Mercenary', 'Witchhunter'], ['Mercenary3', 'Mercenary', 'Gemling Legionnaire'],
    ['Druid1', 'Druid', 'Oracle'], ['Druid2', 'Druid', 'Shaman'], ['Shadow1', 'Shadow', 'Assassin'], ['Shadow2', 'Shadow', 'Infiltrator'],
    ['Monk1', 'Monk', 'Martial Artist'], ['Monk2', 'Monk', 'Invoker'], ['Monk3', 'Monk', 'Acolyte of Chayula'],
    ['kNiGhT', 'Duelist', 'Knight'],
  ])('maps ascendancy %s and infers its class', (ascendancy, classId, ascendancyId) => {
    expect(parseMaxrollPoe2Planner({ profiles: [{ ascendancy }] })).toMatchObject({ classId, ascendancyId });
  });

  it('preserves semantic build data through PoB XML export and import', () => {
    const build = parseMaxrollPoe2Planner(planner(), { resolvers });
    const restored = xmlToBuild(buildToPobXml(build));
    expect(restored).toMatchObject({ game: 'poe2', classId: 'Duelist', ascendancyId: 'Knight', level: 30,
      activeTreeSpecIndex: 2, activeItemSetIndex: 2, activeSkillSetIndex: 2 });
    expect(restored.treeSpecs).toHaveLength(3);
    expect(restored.itemSets).toHaveLength(3);
    expect(restored.skillSets).toHaveLength(3);
    expect(restored.tree.allocationOrder).toEqual(build.tree.allocationOrder);
    expect(restored.tree.ascendancyAllocationOrder).toEqual(build.tree.ascendancyAllocationOrder);
    expect(restored.tree.attributeOverrides).toEqual(build.tree.attributeOverrides);
    expect(restored.tree.weaponSet3NodeIds).toEqual([111]);
    const weapon = restored.items[restored.equipped['Weapon 1']!]!;
    expect(weapon.runes).toEqual(['Glacial Rune', 'Storm Rune']);
    expect(weapon.implicits).toContain('+12% to Cold Resistance');
    expect(weapon.explicits).toContain('+5 to maximum Mana');
    expect(restored.items[restored.equipped['Weapon 1 Swap']!]?.name).toBe('Example Blade');
    expect(restored.items[restored.tree.socketedJewels![120]!]!.baseName).toBe('Ruby');
    expect(restored.skills.flatMap(group => group.gems).map(gem => [gem.gemId, gem.level, gem.quality, gem.enabled, gem.corrupted]))
      .toEqual(build.skills.flatMap(group => group.gems).map(gem => [gem.gemId, gem.level, gem.quality, gem.enabled, gem.corrupted]));
    expect(restored.notes).toBe(build.notes);
  });

  it('supports supplied stat formatting and nested mod maps without requiring the data worker', () => {
    const formatStats = vi.fn(() => ['+9 to Strength']);
    const build = parseMaxrollPoe2Planner({ items: { 1: { base: 'Metadata/Items/ExampleBase', mods: { explicit: { example: { additional_strength: 9 } } } } },
      profiles: [{ equipment: { variants: [{ items: { Helm: 1 } }] } }] }, { resolvers: { formatStats } });
    expect(build.items[build.equipped.Helmet!]?.baseName).toBe('Example Base');
    expect(formatStats).toHaveBeenCalledWith(undefined, { example: { additional_strength: 9 } });
    const fallback = parseMaxrollPoe2Planner({ items: { 1: { mods: { explicit: { example: { additional_strength: 9 } } } } },
      profiles: [{ equipment: { variants: [{ items: { Helm: 1 } }] } }] });
    expect(fallback.items[fallback.equipped.Helmet!]?.explicits).toEqual(['+9 to Strength']);
  });

  it.each([null, [], {}, { profiles: [] }, { profiles: [null] }, { data: '{' }, { data: 'null' }, { game: 'poe1', data: {} }])(
    'rejects malformed planner bodies %j', raw => {
      expect(() => parseMaxrollPoe2Planner(raw as MaxrollPoe2PlannerData)).toThrow(/Maxroll/);
    },
  );
});

describe('Maxroll PoE 2 tree versions', () => {
  it('selects 0.5 only for the legacy season or profile version', () => {
    expect(resolveMaxrollPoe2TreeVersion({ season: '404' })).toBe('0_5');
    expect(resolveMaxrollPoe2TreeVersion({ season: 404 })).toBe('0_5');
    expect(resolveMaxrollPoe2TreeVersion({}, { version: 404 })).toBe('0_5');
    expect(resolveMaxrollPoe2TreeVersion({ season: '405' }, { version: '1.0' })).toBeUndefined();
    expect(resolveMaxrollPoe2TreeVersion({})).toBeUndefined();
  });

  it.each(['season', 'active profile'] as const)('loads 0.5 before converting a legacy %s', async source => {
    const payload = source === 'season'
      ? { season: '404', data: { profiles: [{}] } }
      : { data: JSON.stringify({ activeProfile: 1, profiles: [{ version: 405 }, { version: '404' }] }) };
    const fetchImpl = async () => new Response(JSON.stringify(payload));
    const ensureTreeVersion = vi.fn(async (version: string) => {
      await Promise.resolve();
      registerTreeData({ ...tree, version });
    });
    const build = await fetchMaxrollPoe2PlannerBuild('legacy', undefined, { fetchImpl, ensureTreeVersion });
    expect(ensureTreeVersion).toHaveBeenCalledExactlyOnceWith('0_5');
    expect(build.tree.treeVersion).toBe('0_5');
    expect(parseMaxrollPoe2Planner(payload).tree.treeVersion).toBe('0_5');
  });

  it('keeps the latest registered tree for current planners', async () => {
    const fetchImpl = async () => new Response(JSON.stringify({ season: 405, data: { profiles: [{}] } }));
    const ensureTreeVersion = vi.fn();
    const build = await fetchMaxrollPoe2PlannerBuild('current', undefined, { fetchImpl, ensureTreeVersion });
    expect(ensureTreeVersion).not.toHaveBeenCalled();
    expect(build.tree.treeVersion).toBe('1_0');
  });
});

describe('fetchMaxrollPoe2PlannerBuild', () => {
  it('fetches directly by ID or planner URL and forwards resolvers', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(planner())));
    const build = await fetchMaxrollPoe2PlannerBuild('fjeurk08', undefined, { fetchImpl, resolvers });
    expect(fetchImpl).toHaveBeenCalledWith('https://planners.maxroll.gg/profiles/poe2/fjeurk08');
    expect(build.items[build.equipped['Weapon 1']!]?.baseName).toBe('Claymore');
  });

  it('builds the encoded proxy URL for a planner URL', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(planner())));
    await fetchMaxrollPoe2PlannerBuild('https://maxroll.gg/poe2/planner/fjeurk08?profile=1', 'https://example.test/api/proxy/', { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledWith('https://example.test/api/proxy?url=https%3A%2F%2Fplanners.maxroll.gg%2Fprofiles%2Fpoe2%2Ffjeurk08');
  });

  it('rejects invalid input before fetching', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    for (const input of ['community-builds', 'bad', 'https://maxroll.gg/poe2/pob/fjeurk08']) {
      await expect(fetchMaxrollPoe2PlannerBuild(input, undefined, { fetchImpl })).rejects.toThrow(/Invalid Maxroll/);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports HTTP, JSON, malformed body and network failures clearly', async () => {
    const cases: Array<[() => Promise<Response>, RegExp]> = [
      [async () => new Response('', { status: 404 }), /HTTP 404/],
      [async () => new Response('{'), /invalid JSON/],
      [async () => new Response('{}'), /no valid profiles/],
      [async () => { throw new Error('offline'); }, /Unable to fetch/],
    ];
    for (const [fetchImpl, message] of cases) {
      await expect(fetchMaxrollPoe2PlannerBuild('fjeurk08', undefined, { fetchImpl })).rejects.toThrow(message);
    }
  });

  it('resolves visual IDs in either name field and exports localized Offhand3 hints without raw IDs', () => {
    registerPoe2MetadataIndex(readCatalog('metadata-index'));
    const build = parseMaxrollPoe2Planner({
      profiles: [{ equipment: { variants: [{ items: { Offhand3: 1, Belt: 2, Weapon2: 3 } }] } }],
      items: {
        1: { base: 'Metadata/Items/Armours/Shields/FourShieldStrDex1', unique: 'FourUniqueShieldStrDex1', rarity: 'unique',
          stats: { explicit: {
            'recover_%_maximum_life_on_kill': -1, 'recover_%_maximum_mana_on_kill': -1, 'skill_effect_duration_+%': 50,
          } } },
        2: { name: 'FourUniqueBelt18__' },
        3: { unique: 'FourUniqueOneHandSword1c' },
      },
    });
    const shield = build.items[build.equipped['Weapon 2 Set 3']!]!;
    expect(shield).toMatchObject({
      name: "Arvil's Wheel", baseName: 'Hardwood Targe', rarity: 'UNIQUE', nameZh: '阿维尔之轮', nameZhTw: '阿瓦爾之輪',
      explicits: ['Lose 1% of maximum Life on Kill', 'Lose 1% of maximum Mana on Kill', '50% increased Skill Effect Duration'],
    });
    expect(build.items[build.equipped.Belt!]).toMatchObject({ name: 'Headhunter', rarity: 'UNIQUE' });
    expect(build.items[build.equipped['Weapon 1 Swap']!]?.name).toBe('Greentusk');
    expect(buildToPobXml(build)).not.toContain('FourUnique');
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const exported = exportBuildToPoe2BuildPlanner(build, { locale });
      const slot = exported.file.inventory_slots?.find(entry => entry.inventory_id === 'Offhand3');
      expect(slot?.unique_name).toBe("Arvil's Wheel");
      expect(slot?.additional_text).toContain({ en: shield.name, 'zh-CN': shield.nameZh, 'zh-TW': shield.nameZhTw }[locale]);
      expect(exported.json).not.toContain('FourUnique');
      expect(exported.warnings.map(warning => warning.code)).not.toContain('unknown_unique_item');
    }
  });

  it('imports rare glove and ring leech rolls once in display units through XML', () => {
    registerPoe2MetadataIndex(readCatalog('metadata-index'));
    registerCraftMods(readCatalog('craft-mods'));
    const life = { base_life_leech_from_physical_attack_damage_permyriad: 802 };
    const mana = { base_mana_leech_from_physical_attack_damage_permyriad: 690 };
    const build = parseMaxrollPoe2Planner({
      profiles: [{ equipment: { variants: [{ items: { Gloves: 1, Ring: 2 } }] } }],
      items: {
        1: { base: 'Armours/Gloves/FourGlovesStr6Endgame', name: 'Test Grip', rarity: 'rare',
          stats: { explicit: life }, mods: { explicit: { LifeLeech4: life } } },
        2: { base: 'Rings/FourRing9', name: 'Test Band', rarity: 'rare',
          stats: { explicit: mana }, mods: { explicit: { ManaLeech3: mana } } },
      },
    });
    for (const result of [build, xmlToBuild(buildToPobXml(build))]) {
      expect(result.items[result.equipped.Gloves!]?.explicits).toEqual(['Leech 8.02% of Physical Attack Damage as Life']);
      expect(result.items[result.equipped['Ring 1']!]?.explicits).toEqual(['Leech 6.9% of Physical Attack Damage as Mana']);
    }
  });

  it('uses shipped PoE 2 metadata index and craft mods by default and maps 2H default sword attack', () => {
    registerPoe2MetadataIndex(readCatalog('metadata-index'));
    registerCraftMods(readCatalog('craft-mods'));

    const build = parseMaxrollPoe2Planner({
      id: 'default_meta_case',
      name: 'Default Resolver Test',
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [{
          name: 'Act 2',
          class: 'StrDexFour',
          ascendancy: 'Duelist2',
          level: 30,
          equipment: { active: 0, variants: [{ name: 'Set 1', items: { Weapon: 'w1', BodyArmour: 'b1' } }] },
          skills: {
            active: 0,
            steps: [{
              name: 'Default',
              skills: [{
                gems: [
                  { id: 'Metadata/Items/Gem/SkillGemPlayerDefault2HSword', level: 19 },
                  { id: 'Metadata/Items/Gem/SupportGemMartialTempo', level: 20 },
                ],
              }],
            }],
          },
          passives: { active: 0, variants: [{ name: 'Step 1', history: [110] }] },
        }],
        items: {
          w1: {
            base: 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword8',
            rarity: 'rare',
            stats: {
              explicit: {
                local_physical_damage_min: 12,
                local_physical_damage_max: 23,
                'local_physical_damage_+%': 50,
              },
            },
            mods: {
              explicit: {
                LocalAddedPhysicalDamageTwoHand4: {
                  local_minimum_added_physical_damage: 12,
                  local_maximum_added_physical_damage: 23,
                },
                LocalIncreasedPhysicalDamagePercent2: { 'local_physical_damage_+%': 50 },
              },
            },
          },
          b1: {
            base: 'Metadata/Items/Armours/BodyArmours/FourBodyStr7',
            rarity: 'rare',
            sockets: ['Metadata/Items/SoulCores/RuneCold', 'Metadata/Items/SoulCores/RuneLightning'],
            stats: {
              rune: {
                'base_cold_damage_resistance_%': 14,
                'base_lightning_damage_resistance_%': 14,
              },
            },
          },
        },
      }),
    });

    const weapon = build.items[build.equipped['Weapon 1']!]!;
    expect(weapon.baseName).toBe('Saw Blade');
    expect(weapon.explicits).toContain('Adds 12 to 23 Physical Damage');
    expect(weapon.explicits).toContain('50% increased Physical Damage');

    const body = build.items[build.equipped['Body Armour']!]!;
    expect(body.baseName).toBe('Full Plate');
    expect(body.runes).toEqual(['Glacial Rune', 'Storm Rune']);
    expect(body.implicits).toContain('+14% to Cold Resistance');
    expect(body.implicits).toContain('+14% to Lightning Resistance');
    expect(body.rawText).toContain('{rune}+14% to Cold Resistance');
    expect(body.rawText).toContain('{rune}+14% to Lightning Resistance');
    expect(body.modLines).toContainEqual({ line: '+14% to Cold Resistance', bucket: 'rune' });
    expect(body.modLines).toContainEqual({ line: '+14% to Lightning Resistance', bucket: 'rune' });

    expect(build.skills[0]?.gems.map(entry => entry.gemId)).toEqual(['poe2_swordslash', 'poe2_support']);
  });

  it('places final Sceptre Spirit in implicits for clean Spirit header XML export and folds local elemental damage on precomputed weapons', () => {
    const build = parseMaxrollPoe2Planner({
      id: 'spirit_and_ele_case',
      name: 'Spirit & Ele Test',
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [{
          name: 'Main',
          class: 'StrDexFour',
          level: 50,
          equipment: { active: 0, variants: [{ name: 'Set 1', items: { Weapon: 'w1', Offhand: 's1' } }] },
          skills: { active: 0, steps: [{ name: 'Default', skills: [] }] },
          passives: { active: 0, variants: [{ name: 'Step 1', history: [110] }] },
        }],
        items: {
          w1: {
            base: 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword3',
            rarity: 'rare',
            properties: { physicalMin: 100, physicalMax: 150, critChance: 6, attacksPerSecond: 1.4 },
            stats: {
              explicit: {
                local_minimum_added_fire_damage: 30,
                local_maximum_added_fire_damage: 50,
              },
            },
          },
          s1: {
            base: 'Metadata/Items/Weapons/OneHandWeapons/Sceptres/FourSceptre2',
            rarity: 'rare',
            properties: { spirit: 150 },
            stats: { explicit: { 'local_spirit_+%': 50 } },
          },
        },
      }),
    }, {
      resolvers: {
        resolveBaseName: (p) => p.includes('Sceptre') ? 'Rattling Sceptre' : 'Claymore',
        formatStats: (stats) => {
          const out: string[] = [];
          if (stats?.local_minimum_added_fire_damage && stats?.local_maximum_added_fire_damage) {
            out.push(`Adds ${stats.local_minimum_added_fire_damage} to ${stats.local_maximum_added_fire_damage} Fire Damage`);
          }
          if (stats?.['local_spirit_+%']) out.push(`${stats['local_spirit_+%']}% increased Spirit`);
          return out;
        },
      },
    });

    const weapon = build.items[build.equipped['Weapon 1']!]!;
    expect(weapon.localStatsPrecomputed).toBe(true);
    expect(weapon.weaponStats?.elementalDamage).toEqual({ Fire: [30, 50] });

    const sceptre = build.items[build.equipped['Weapon 2']!]!;
    expect(sceptre.implicits).toContain('+150 to Spirit');
    expect(sceptre.explicits).not.toContain('+150 to Spirit');

    const xml = buildToPobXml(build);
    expect(xml).toContain('Spirit: 150');
    expect(xml).toContain('Fire Damage: 30-50');
  });

  it('throws typed MaxrollPlannerImportError codes for fetch and parse failures', async () => {
    await expect(fetchMaxrollPoe2PlannerBuild('https://example.test/bad')).rejects.toMatchObject({
      name: 'MaxrollPlannerImportError',
      code: 'MAXROLL_PLANNER_INVALID_URL',
    });
    await expect(
      fetchMaxrollPoe2PlannerBuild('fjeurk08', undefined, { fetchImpl: async () => new Response('', { status: 404 }) }),
    ).rejects.toMatchObject({
      code: 'MAXROLL_PLANNER_NOT_FOUND',
      status: 404,
    });
    await expect(
      fetchMaxrollPoe2PlannerBuild('fjeurk08', undefined, { fetchImpl: async () => new Response('', { status: 502 }) }),
    ).rejects.toMatchObject({
      code: 'MAXROLL_PLANNER_HTTP_ERROR',
      status: 502,
    });
    await expect(
      fetchMaxrollPoe2PlannerBuild('fjeurk08', undefined, { fetchImpl: async () => { throw new Error('offline'); } }),
    ).rejects.toMatchObject({
      code: 'MAXROLL_PLANNER_NETWORK_ERROR',
    });
    expect(() => parseMaxrollPoe2Planner({ game: 'poe1', data: '{}' })).toThrow(MaxrollPlannerImportError);
  });

  it('selects the active skill set from skills.step when present (matching live Maxroll API)', () => {
    const build = parseMaxrollPoe2Planner({
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [
          {
            name: 'Main',
            class: 'Duelist',
            ascendancy: 'Knight',
            level: 90,
            skills: {
              step: 1,
              steps: [
                { name: 'Old', skills: [{ name: 'Old Skill', gems: [{ id: 'Metadata/Items/Gems/SkillGemBloodiedBlade', level: 10 }] }] },
                { name: 'Current', skills: [{ name: 'Current Skill', gems: [{ id: 'SkillGemCyclone', level: 20 }] }] },
              ],
            },
          },
        ],
      }),
    });
    expect(build.activeSkillSetIndex).toBe(1);
    expect(build.skillSets?.[1]?.title).toContain('Current');
    expect(build.skills[0]?.label).toBe('Current Skill');
  });

  it('auto-links allocated ascendancy-granted skills without duplicating explicit gems or overriding main skill', () => {
    const build = parseMaxrollPoe2Planner({
      id: 'asc_grant_case',
      name: 'Knight Squire Auto-Grant',
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [{
          name: 'Act 2',
          class: 'StrDexFour',
          ascendancy: 'Duelist2',
          level: 30,
          passives: { active: 0, variants: [{ name: 'Step 1', history: [110, 203] }] },
          skills: {
            active: 0,
            steps: [{
              name: 'Default',
              skills: [{
                gems: [
                  { id: 'Metadata/Items/Gems/SkillGemBloodiedBlade', level: 10 },
                  { id: 'Metadata/Items/Gem/SupportGemMartialTempo', level: 10 },
                ],
              }],
            }],
          },
          equipment: { active: 0, variants: [{ name: 'Set 1', items: {} }] },
        }],
        items: {},
      }),
    });

    expect(build.mainSkillGroupId).toBe('maxroll_skills_0_0');
    const squireGroup = build.skills.find(group => group.gems.some(g => g.gemId === 'poe2_summonsquire'));
    expect(squireGroup).toMatchObject({
      id: 'sg_grant_maxroll_skills_0_0',
      label: 'Summon Squire',
      enabled: true,
      source: 'Ascendancy:Esteemed Mentor',
      weaponSets: [1, 2, 3],
      gems: [{ gemId: 'poe2_summonsquire', level: 20, quality: 0, enabled: true, fromItem: true }],
    });

    const xml = buildToPobXml(build);
    expect(xml).toContain('source="Ascendancy:Esteemed Mentor"');
    const restored = xmlToBuild(xml);
    expect(restored.skills.some(group => group.gems.some(g => g.gemId === 'poe2_summonsquire'))).toBe(true);

    const explicitBuild = parseMaxrollPoe2Planner({
      id: 'asc_grant_dedup',
      name: 'Knight Squire Explicit',
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [{
          name: 'Act 2',
          class: 'StrDexFour',
          ascendancy: 'Duelist2',
          level: 30,
          passives: { active: 0, variants: [{ name: 'Step 1', history: [110, 203] }] },
          skills: {
            active: 0,
            steps: [{
              name: 'Default',
              skills: [{ gems: [{ id: 'Metadata/Items/Gems/SkillGemAscendancySquireCompanion', level: 12 }] }],
            }],
          },
          equipment: { active: 0, variants: [{ name: 'Set 1', items: {} }] },
        }],
        items: {},
      }),
    });
    expect(explicitBuild.skills.filter(group => group.gems.some(g => g.gemId === 'poe2_summonsquire'))).toHaveLength(1);
  });

  it('ignores null or empty socket entries on items while preserving total socketCount', () => {
    const build = parseMaxrollPoe2Planner({
      id: 'null_socket_regression',
      name: 'Null Socket Regression',
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [{
          name: 'Endgame',
          class: 'Monk',
          ascendancy: 'Monk1',
          level: 94,
          passives: { active: 0, variants: [{ name: 'Step 1', history: [] }] },
          skills: { step: 0, steps: [{ name: 'Default', skills: [] }] },
          equipment: { active: 0, variants: [{ name: 'Set 1', items: { Weapon: 'w1', BodyArmour: 'b1' } }] },
        }],
        items: {
          w1: {
            base: 'Metadata/Items/Weapons/TwoHandWeapons/Staves/Warstaff1',
            rarity: 'Rare',
            name: 'Empty Socket Quarterstaff',
            sockets: ['Metadata/Items/SoulCores/SoulCoreCold', null, ''],
          },
          b1: {
            base: 'Metadata/Items/Armours/BodyArmours/BodyInt1',
            rarity: 'Rare',
            name: 'All Empty Sockets Armour',
            sockets: [null, null],
          },
        },
      }),
    }, { resolvers });
    const weapon = build.items[build.equipped['Weapon 1']!]!;
    expect(weapon.sockets).toBe('S S S');
    expect(weapon.socketCount).toBe(3);
    expect(weapon.filledSocketCount).toBe(1);
    expect(weapon.runes).toEqual(['Soul Core Cold']);
    const body = build.items[build.equipped['Body Armour']!]!;
    expect(body.sockets).toBe('S S');
    expect(body.socketCount).toBe(2);
    expect(body.filledSocketCount).toBe(0);
    expect(body.runes).toEqual([]);

    const restored = xmlToBuild(buildToPobXml(build));
    const rtWeapon = restored.items[restored.equipped['Weapon 1']!]!;
    expect(rtWeapon.sockets).toBe('S S S');
    expect(rtWeapon.socketCount).toBe(3);
    expect(rtWeapon.filledSocketCount).toBe(1);
    expect(rtWeapon.runes).toEqual(['Soul Core Cold']);
    const rtBody = restored.items[restored.equipped['Body Armour']!]!;
    expect(rtBody.sockets).toBe('S S');
    expect(rtBody.socketCount).toBe(2);
    expect(rtBody.filledSocketCount).toBe(0);
    expect(rtBody.runes ?? []).toEqual([]);
  });

  it('strips Maxroll internal embed anchor markers like {1} and {6} from profile, tree, equipment, and skill step titles', () => {
    const build = parseMaxrollPoe2Planner({
      id: 'anchor_tag_case',
      name: 'Thorns Ritualist{0}',
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [{
          name: 'Variant 1{1}',
          class: 'DexFour',
          ascendancy: 'Huntress3',
          level: 100,
          passives: { active: 0, variants: [{ name: 'Endgame{2}', history: [110] }] },
          equipment: { active: 0, variants: [{ name: 'End of Campaign & Early Mapping{6}', items: {} }] },
          skills: { step: 0, steps: [{ name: 'Act 1{1}', skills: [] }] },
        }],
        items: {},
      }),
    }, { resolvers });
    expect(build.name).toBe('Thorns Ritualist');
    expect(build.treeSpecs?.[0]?.title).toBe('Variant 1 — Endgame');
    expect(build.itemSets?.[0]?.title).toBe('Variant 1 — End of Campaign & Early Mapping');
    expect(build.skillSets?.[0]?.title).toBe('Variant 1 — Act 1');
    expect(build.notes).not.toMatch(/\{\d+\}/);
    // Maxroll planner imports must not inherit demo sample build shock/power-charge toggles
    expect(build.config.enemyShocked).toBe(false);
    expect(build.config.usePowerCharges).toBe(false);
  });

  it('supports desecrated/mutated sections, Runic Ward, catalysts, ilvl, sanctified/doubleCorrupted flags, and new PoE 2 slots via canonical pipeline', () => {
    const build = parseMaxrollPoe2Planner({
      id: 'maxroll_canonical_w2',
      name: 'Canonical W2 Test',
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [{
          name: 'Endgame',
          class: 'StrDexFour',
          ascendancy: 'Duelist2',
          level: 95,
          passives: { active: 0, variants: [{ name: 'Main', history: [110] }] },
          skills: { step: 0, steps: [{ name: 'Main', skills: [] }] },
          equipment: {
            active: 0,
            variants: [{
              name: 'Main',
              items: {
                BodyArmour: 'body',
                Ring: 'ring',
                Belt: 'belt',
                Charm4: 'c4',
                Charm5: 'c5',
                Charm6: 'c6',
                AssassinCoin1: 'coin1',
                AssassinCoin2: 'coin2',
                IncursionArm: 'arm',
                IncursionLeg: 'leg',
                IncursionArmRight: 'arm_right',
                IncursionArmLeft: 'arm_left',
                'Leg 1': 'leg_right',
                'Leg 2': 'leg_left',
                Chakra: 'chakra',
              },
            }],
          },
        }],
        items: {
          body: {
            base: 'Metadata/Items/Armours/BodyArmours/ExampleBody',
            name: 'Runic Mantle',
            rarity: 'rare',
            ilvl: 85,
            quality: 20,
            doubleCorrupted: true,
            sanctified: true,
            properties: { armour: 400, ward: 320 },
            stats: {
              desecrated: { additional_strength: 18 },
              mutated: { additional_dexterity: 14 },
              explicit: { base_maximum_life: 90 },
            },
          },
          ring: {
            base: 'Gold Ring',
            name: 'Catalyst Band',
            rarity: 'rare',
            ilvl: 82,
            catalyst: 'Lightning Modifiers',
            catalystQuality: 20,
            stats: { explicit: { 'base_lightning_damage_resistance_%': 36 } },
          },
          belt: {
            base: 'Fine Belt',
            rarity: 'rare',
            properties: { charmSlots: 3 },
          },
          c4: { base: 'Stone Charm', rarity: 'magic' },
          c5: { base: 'Silver Charm', rarity: 'magic' },
          c6: { base: 'Golden Charm', rarity: 'magic' },
          coin1: { base: "Prospero's Coin", rarity: 'normal' },
          coin2: { base: "Prospero's Coin", rarity: 'normal' },
          arm: { base: 'Example Arm', rarity: 'rare' },
          leg: { base: 'Example Leg', rarity: 'rare' },
          arm_right: { base: 'Example Right Arm' },
          arm_left: { base: 'Example Left Arm' },
          leg_right: { base: 'Example Right Leg' },
          leg_left: { base: 'Example Left Leg' },
          chakra: { base: 'Example Chakra', rarity: 'rare' },
        },
      }),
    }, { resolvers });

    const body = build.items[build.equipped['Body Armour']!]!;
    expect(body.itemLevel).toBe(85);
    expect(body.armourStats?.armour).toBe(400);
    expect(body.armourStats?.ward).toBe(320);
    expect(body.corrupted).toBe(true);
    expect(body.doubleCorrupted).toBe(true);
    expect(body.sanctified).toBe(true);
    expect(body.explicits).toContain('+18 to Strength');
    expect(body.explicits).toContain('+14 to Dexterity');
    expect(body.explicits).toContain('+90 to maximum Life');
    expect(body.modLines).toContainEqual({ line: '+18 to Strength', bucket: 'explicit', desecrated: true });
    expect(body.modLines).toContainEqual({ line: '+14 to Dexterity', bucket: 'explicit', mutated: true });
    expect(body.rawText).toContain('ItemLevel: 85');
    expect(body.rawText).toContain('Ward: 320');
    expect(body.rawText).toContain('{desecrated}+18 to Strength');
    expect(body.rawText).toContain('{mutated}+14 to Dexterity');
    expect(body.rawText).toContain('Twice Corrupted');
    expect(body.rawText).toContain('Sanctified');

    const ring = build.items[build.equipped['Ring 1']!]!;
    expect(ring.catalyst).toBe("Esh's");
    expect(ring.catalystQuality).toBe(20);
    expect(ring.itemLevel).toBe(82);
    expect(ring.rawText).toContain('CatalystQuality: 20');

    const belt = build.items[build.equipped.Belt!]!;
    expect(belt.charmSlots).toBe(3);
    expect(belt.rawText).toContain('Charm Slots: 3');

    expect(build.equipped['Charm 4']).toBe('maxroll_item_c4');
    expect(build.equipped['Charm 5']).toBe('maxroll_item_c5');
    expect(build.equipped['Charm 6']).toBe('maxroll_item_c6');
    expect(build.equipped["Prospero's Coin 1"]).toBe('maxroll_item_coin1');
    expect(build.equipped["Prospero's Coin 2"]).toBe('maxroll_item_coin2');
    expect(build.equipped.Arm).toBe('maxroll_item_arm');
    expect(build.equipped.Leg).toBe('maxroll_item_leg');
    expect(build.equipped).toMatchObject({
      'Arm 1': 'maxroll_item_arm_right', 'Arm 2': 'maxroll_item_arm_left',
      'Leg 1': 'maxroll_item_leg_right', 'Leg 2': 'maxroll_item_leg_left',
    });
    expect((build.equipped as Record<string, string | undefined>).Chakra).toBe('maxroll_item_chakra');
  });

  it('replays Maxroll history remove, add+remove, weapon-set {id,set}, and empty no-op entries accurately', () => {
    const res: MaxrollPoe2PlannerResponse = {
      id: 'history-replay',
      name: 'Maxroll History Replay',
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [{
          id: 'midgame',
          name: 'Midgame',
          class: 'StrDexFour',
          ascendancy: 'Duelist2',
          level: 90,
          passives: {
            active: 0,
            variants: [{
              name: 'Variant 1',
              history: [
                110,
                111,
                112,
                // Respec node 111
                { remove: [111] },
                // Weapon set 1 and 2 nodes directly in history
                { id: 113, set: 1 },
                { id: 114, set: 2 },
                // Empty no-op step
                {},
                // Combined remove + add (including moving 112 from shared -> set 1, and adding ascendancy 201/202)
                { remove: [112], add: [{ id: 112, set: 1 }, 201, 202] },
                // Respec ascendancy 202 and weapon-set node 114
                { remove: [202, 114] },
                // Add node 120 via add array
                { add: [120] },
              ],
            }],
          },
        }],
        items: {},
      }),
    };

    const build = parseMaxrollPoe2Planner(res, { resolvers });
    // Shared regular + ascendancy nodes: 100 (start), 110, 120, 200 (asc start), 201
    expect(build.tree.allocatedNodeIds).toEqual(expect.arrayContaining([100, 110, 120, 200, 201]));
    // Respecced nodes 111, 114, 202 and weapon-set-moved 112/113 MUST NOT remain in shared allocatedNodeIds
    expect(build.tree.allocatedNodeIds).not.toContain(111);
    expect(build.tree.allocatedNodeIds).not.toContain(112);
    expect(build.tree.allocatedNodeIds).not.toContain(113);
    expect(build.tree.allocatedNodeIds).not.toContain(114);
    expect(build.tree.allocatedNodeIds).not.toContain(202);
    // Weapon Set 1 has 113 & 112; Weapon Set 2 had 114 removed
    expect(build.tree.weaponSet1NodeIds).toEqual(expect.arrayContaining([113, 112]));
    expect(build.tree.weaponSet1NodeIds).toHaveLength(2);
    expect(build.tree.weaponSet2NodeIds).toEqual([]);
    // Allocation orders exclude removed nodes 111, 114, 202
    expect(build.tree.allocationOrder).toEqual([110, 113, 112, 120]);
    expect(build.tree.ascendancyAllocationOrder).toEqual([201]);
  });

  it('fails closed when a legacy 0_5 Maxroll planner is requested while 0_5 tree is unavailable', async () => {
    vi.resetModules();
    const freshData = await import('@webpob/data');
    const freshImporter = await import('./maxrollPlannerImporter.js');
    freshData.registerTreeData({ ...tree, version: '1_0' });
    const legacyPayload = {
      id: 'legacy404',
      season: '404',
      name: 'Legacy 0.5 Build',
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [{ name: 'Main', class: 'Mercenary', ascendancy: 'Gemling Legionnaire', level: 93, version: 404 }],
      }),
    };
    const ensureTreeVersion = vi.fn(async () => {
      // Simulate HTTP 503 where 0_5 failed to register and only 1_0 exists in registry
    });
    await expect(
      freshImporter.fetchMaxrollPoe2PlannerBuild('legacy404', undefined, {
        fetchImpl: async () => new Response(JSON.stringify(legacyPayload), { status: 200 }),
        ensureTreeVersion,
      }),
    ).rejects.toMatchObject({
      name: 'MaxrollPlannerImportError',
      code: 'MAXROLL_PLANNER_CATALOG_UNAVAILABLE',
    });
    expect(ensureTreeVersion).toHaveBeenCalledWith('0_5');
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, CharacterClassDef, Item } from '@webpob/core';
import {
  createDefaultConfig,
  getGemById,
  getTreeForGame,
  hydrateCompactTree,
  registerBaseItems,
  registerClassesData,
  registerGemsData,
  registerTreeData,
  registerUniques,
  setLatestTreeVersion,
  type CompactGemsPayload,
  type CompactTreePayload,
} from '@webpob/data';
import { POE2_ALL_ASCENDANCY_META } from './exportMetadata.js';
import {
  exportBuildToPoe2BuildPlanner,
  importBuildFromPoe2BuildPlanner,
  isPoe2BuildPlannerJson,
  sanitizePoe2BuildPlannerFilename,
  stripPoe2BuildPlannerMarkup,
  type Poe2BuildPlannerFile,
} from './poe2BuildPlanner.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const DATA_DIR = path.join(REPO_ROOT, 'apps/web/public/data');
const FIXTURE_DIR = path.join(REPO_ROOT, 'fixtures/poe2-build-planner');

let tree10SidSet = new Set<string>();
let tree05SidSet = new Set<string>();
let gemGidSet = new Set<string>();
const validAscendancyInternalIds = new Set<string>(
  Object.values(POE2_ALL_ASCENDANCY_META).map((meta) => meta.internalId),
);

function readFixture(name: string): string {
  return fs.readFileSync(path.join(FIXTURE_DIR, name), 'utf8');
}

function findNodeIdBySid(treeVersion: string, sid: string): number {
  const tree = getTreeForGame('poe2', treeVersion);
  const found = Object.values(tree.nodes).find(
    (node) => node.stringId === sid && !node.isClassOptionShadow,
  );
  if (!found) throw new Error(`Passive stringId "${sid}" not found in tree ${treeVersion}`);
  return found.id;
}

function assertExportWhitelist(file: Poe2BuildPlannerFile, sidSet: ReadonlySet<string>): void {
  if (file.ascendancy !== undefined) {
    expect(validAscendancyInternalIds.has(file.ascendancy)).toBe(true);
  }
  for (const p of file.passives ?? []) {
    const id = typeof p === 'string' ? p : p.id;
    expect(sidSet.has(id), `Expected passive stringId "${id}" in official tree sid set`).toBe(true);
  }
  for (const s of file.skills ?? []) {
    const sid = typeof s === 'string' ? s : s.id;
    expect(sid.startsWith('Metadata/Items/Gem') || sid.startsWith('Metadata/items/Gem')).toBe(true);
    expect(sid).not.toMatch(/SkillGem.*Support/i);
    expect(gemGidSet.has(sid), `Expected skill id "${sid}" in poe2-gems.json gid set`).toBe(true);
    if (typeof s === 'object' && s.support_skills) {
      for (const sup of s.support_skills) {
        const supId = typeof sup === 'string' ? sup : sup.id;
        expect(supId.startsWith('Metadata/Items/Gem') || supId.startsWith('Metadata/items/Gem')).toBe(true);
        expect(supId).not.toMatch(/SkillGem.*Support/i);
        expect(gemGidSet.has(supId), `Expected support id "${supId}" in poe2-gems.json gid set`).toBe(true);
      }
    }
  }
  for (const slot of file.inventory_slots ?? []) {
    expect(slot.inventory_id).not.toBe('Trinket1');
  }
}

beforeAll(() => {
  const rawTree10 = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'poe2-tree-1_0.json'), 'utf8'),
  ) as CompactTreePayload;
  const rawTree05 = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'poe2-tree-0_5.json'), 'utf8'),
  ) as CompactTreePayload;
  const rawGems = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'poe2-gems.json'), 'utf8'),
  ) as CompactGemsPayload;
  const rawUniques = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'poe2-uniques.json'), 'utf8'),
  );
  const rawBases = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'poe2-bases.json'), 'utf8'),
  );
  const rawClasses = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'poe2-classes.json'), 'utf8'),
  ) as { classes: CharacterClassDef[] };

  registerTreeData(hydrateCompactTree(rawTree10));
  registerTreeData(hydrateCompactTree(rawTree05));
  setLatestTreeVersion('poe2', '1_0');
  registerGemsData('poe2', rawGems);
  registerUniques(rawUniques);
  registerBaseItems(rawBases);
  registerClassesData('poe2', rawClasses.classes);

  tree10SidSet = new Set(rawTree10.nodes.map((n) => n.sid).filter((s): s is string => Boolean(s)));
  tree05SidSet = new Set(rawTree05.nodes.map((n) => n.sid).filter((s): s is string => Boolean(s)));
  gemGidSet = new Set(rawGems.gems.map((g) => g.gid).filter((s): s is string => Boolean(s)));
});

describe('stripPoe2BuildPlannerMarkup', () => {
  it('unwraps nested GGG color, bold, italic, and rgb tags and normalizes CRLF', () => {
    expect(stripPoe2BuildPlannerMarkup('<m>{<red>{Strength +5 is recommended}}')).toBe(
      'Strength +5 is recommended',
    );
    expect(
      stripPoe2BuildPlannerMarkup(
        '<b>{<m>{Allocation Step #10}}\r\n<s>{- }<i>{<s>{Next node: Attribute (<rgb(200, 103, 110)>{Attribute})}}',
      ),
    ).toBe('Allocation Step #10\n- Next node: Attribute (Attribute)');
    expect(
      stripPoe2BuildPlannerMarkup('<rgb(175, 96, 37)>{<b>{<m>{The Hallowed Monarch}}}'),
    ).toBe('The Hallowed Monarch');
  });

  it('preserves literal braces outside markup tags', () => {
    expect(stripPoe2BuildPlannerMarkup('<green>{Adds {5} Fire}')).toBe('Adds {5} Fire');
  });
});

describe('sanitizePoe2BuildPlannerFilename', () => {
  it('replaces forbidden filename characters and prevents double .build.build', () => {
    expect(sanitizePoe2BuildPlannerFilename('Titan: Slam/War<cry>*?|"')).toBe('Titan- Slam-War-cry.build');
    expect(sanitizePoe2BuildPlannerFilename('My Build.build')).toBe('My Build.build');
    expect(sanitizePoe2BuildPlannerFilename('My Build.BUILD.build')).toBe('My Build.build');
    expect(sanitizePoe2BuildPlannerFilename('   ///   ')).toBe('webpob-build.build');
    expect(sanitizePoe2BuildPlannerFilename('萬兵之主雙手劍 頂配')).toBe('萬兵之主雙手劍 頂配.build');
  });
});

describe('isPoe2BuildPlannerJson', () => {
  it('detects all 6 real fixtures and UTF-8 BOM prefixed JSON', () => {
    const fixtures = [
      'ggg-official-titan.build',
      'maxroll-1_0-luminary-snapshot.build',
      'maxroll-1_0-knight-leveling.build',
      'community-1_0-maa-sword-zh-tw.build',
      'mobalytics-0_5-coc-comet.build',
      'minimal-skills-only.build',
    ];
    for (const file of fixtures) {
      const content = readFixture(file);
      expect(isPoe2BuildPlannerJson(content), file).toBe(true);
      expect(isPoe2BuildPlannerJson(`\uFEFF${content}`), `${file} with BOM`).toBe(true);
    }
    expect(isPoe2BuildPlannerJson(JSON.stringify({ name: 'Starter', ascendancy: 'Duelist1' }))).toBe(true);
  });

  it('rejects PoB codes, XML, GGG character/passives JSON, WebPoB Build JSON, Maxroll JSON, and garbage', () => {
    expect(isPoe2BuildPlannerJson('eNrtWktv2zYQvh9g_wOBA7p0sB0')).toBe(false);
    expect(isPoe2BuildPlannerJson('<PathOfBuilding><Build /></PathOfBuilding>')).toBe(false);
    expect(
      isPoe2BuildPlannerJson(
        JSON.stringify({
          character: { name: 'Hero', class: 'Warrior', level: 90 },
          items: [{ id: '1', baseType: 'Iron Ring' }],
        }),
      ),
    ).toBe(false);
    expect(
      isPoe2BuildPlannerJson(JSON.stringify({ character: 1, hashes: [101, 102], hashes_ex: [] })),
    ).toBe(false);
    expect(
      isPoe2BuildPlannerJson(
        JSON.stringify({
          name: 'WebPoB Build',
          game: 'poe2',
          tree: { allocatedNodeIds: [1] },
          skills: [{ id: 'sg_1', label: 'Spark', gems: [] }],
        }),
      ),
    ).toBe(false);
    expect(
      isPoe2BuildPlannerJson(JSON.stringify({ name: 'Maxroll', profiles: [{ name: 'Endgame' }] })),
    ).toBe(false);
    expect(isPoe2BuildPlannerJson('{}')).toBe(false);
    expect(isPoe2BuildPlannerJson('[]')).toBe(false);
    expect(isPoe2BuildPlannerJson('{"name":"Only Name"}')).toBe(false);
    expect(isPoe2BuildPlannerJson('{"name":"Hero","skills":[]}')).toBe(false);
    expect(isPoe2BuildPlannerJson('{"name":"John","skills":["TypeScript"]}')).toBe(false);
    expect(
      isPoe2BuildPlannerJson(
        JSON.stringify({
          name: 'OAuthChar',
          equipment: [{ id: '1', baseType: 'Iron Ring' }],
          passives: { hashes: [101, 102] },
          skills: [{ id: 'hex123', baseType: 'Spark', socketedItems: [] }],
        }),
      ),
    ).toBe(false);
    expect(
      isPoe2BuildPlannerJson(
        JSON.stringify({
          name: 'webpob',
          version: '0.9.51',
          scripts: { test: 'vitest' },
        }),
      ),
    ).toBe(false);
    expect(isPoe2BuildPlannerJson('not valid json at all')).toBe(false);
  });
});

describe('Real fixture imports (all 6 fixtures)', () => {
  it('imports ggg-official-titan.build (Warrior / Titan, 34 passives, attr overrides, 4 skills / 8 supports, 9 slot hints)', () => {
    const raw = readFixture('ggg-official-titan.build');
    const { build, diagnostics } = importBuildFromPoe2BuildPlanner(raw);

    expect(build.game).toBe('poe2');
    expect(build.classId).toBe('Warrior');
    expect(build.ascendancyId).toBe('Titan');
    expect(diagnostics.treeVersion).toBe('1_0');
    expect(diagnostics.matchedPassives).toBe(34);
    expect(diagnostics.skippedPassives).toEqual([]);
    expect(diagnostics.matchedSkills).toBe(4);
    expect(diagnostics.matchedSupports).toBe(8);
    expect(diagnostics.skippedGems).toEqual([]);
    expect(diagnostics.slotHintCount).toBe(9);

    const str17Id = findNodeIdBySid('1_0', 'strength17');
    const str19Id = findNodeIdBySid('1_0', 'strength19');
    expect(build.tree.attributeOverrides?.[str17Id]).toBe('str');
    expect(build.tree.attributeOverrides?.[str19Id]).toBe('int');

    expect(build.skills).toHaveLength(4);
    expect(build.notes).toContain('Author: Grinding Gear Games');
    expect(build.notes).toContain('Any Two Handed Mace');
    expect(build.notes).toContain('Level of all melee skills');
    expect(build.notes).not.toContain('<grey>{');
  });

  it('imports maxroll-1_0-luminary-snapshot.build (Duelist / Knight, 124 passives, 13 skills / 34 supports, 3 uniques, Trinket1 charms)', () => {
    const raw = readFixture('maxroll-1_0-luminary-snapshot.build');
    const { build, diagnostics } = importBuildFromPoe2BuildPlanner(raw);

    expect(build.classId).toBe('Duelist');
    expect(build.ascendancyId).toBe('Knight');
    expect(diagnostics.treeVersion).toBe('1_0');
    expect(diagnostics.matchedPassives).toBe(124);
    expect(diagnostics.skippedPassives).toEqual([]);
    expect(diagnostics.matchedSkills).toBe(13);
    expect(diagnostics.matchedSupports).toBe(34);
    expect(diagnostics.matchedSkills + diagnostics.matchedSupports).toBe(47);
    expect(diagnostics.skippedGems).toEqual([]);
    expect(diagnostics.equippedUniqueCount).toBe(3);

    const helmItem = build.equipped.Helmet ? build.items[build.equipped.Helmet] : undefined;
    const bodyItem = build.equipped['Body Armour'] ? build.items[build.equipped['Body Armour']] : undefined;
    const ring2Item = build.equipped['Ring 2'] ? build.items[build.equipped['Ring 2']] : undefined;
    expect(helmItem?.name).toBe('The Hallowed Monarch');
    expect(helmItem?.rarity).toBe('UNIQUE');
    expect(bodyItem?.name).toBe('The Fallen Formation');
    expect(bodyItem?.rarity).toBe('UNIQUE');
    expect(ring2Item?.name).toBe('Grip of Kulemak');
    expect(ring2Item?.rarity).toBe('UNIQUE');

    // Verify Maxroll Next-node RGB does NOT override Option RGB (attributes64 has Next node blue, Option red -> 'str')
    const attr64Id = findNodeIdBySid('1_0', 'attributes64');
    const str40Id = findNodeIdBySid('1_0', 'strength40_');
    const str85Id = findNodeIdBySid('1_0', 'strength85');
    expect(build.tree.attributeOverrides?.[attr64Id]).toBe('str');
    expect(build.tree.attributeOverrides?.[str40Id]).toBe('int');
    expect(build.tree.attributeOverrides?.[str85Id]).toBe('dex');

    // Multi-choice Knight ascendancy options
    const bannerlordId = findNodeIdBySid('1_0', 'AscendancyDuelist2Notable6');
    const crusadeId = findNodeIdBySid('1_0', 'AscendancyDuelist2Notable9');
    expect(build.tree.masteryEffects[bannerlordId]).toBe('55212'); // Bannerlord of the Ezomyte
    expect(build.tree.masteryEffects[crusadeId]).toBe('48839'); // Crusade of Justice

    // Trinket1 slots mapped cleanly to Charm 1/2/3 in notes
    expect(build.notes).toContain('[Charm 1]\nThawing Charm');
    expect(build.notes).toContain('[Charm 2]\nStaunching Charm');
    expect(build.notes).toContain('[Charm 3]\nGolden Charm');
    expect(build.notes).toContain('Link: https://maxroll.gg/poe2/planner/l06b4z02');
  });

  it('imports maxroll-1_0-knight-leveling.build (Duelist / Knight, 82 passives, RGB attrs, Bannerlord of the Vaal & Lead the Crusade)', () => {
    const raw = readFixture('maxroll-1_0-knight-leveling.build');
    const { build, diagnostics } = importBuildFromPoe2BuildPlanner(raw);

    expect(build.classId).toBe('Duelist');
    expect(build.ascendancyId).toBe('Knight');
    expect(diagnostics.treeVersion).toBe('1_0');
    expect(diagnostics.matchedPassives).toBe(82);
    expect(diagnostics.skippedPassives).toEqual([]);
    expect(diagnostics.matchedSkills).toBe(10);
    expect(diagnostics.matchedSupports).toBe(12);
    expect(diagnostics.skippedGems).toEqual([]);

    const dex30Id = findNodeIdBySid('1_0', 'dexterity30_');
    const str37Id = findNodeIdBySid('1_0', 'strength37');
    const str79Id = findNodeIdBySid('1_0', 'strength79');
    expect(build.tree.attributeOverrides?.[dex30Id]).toBe('str');
    expect(build.tree.attributeOverrides?.[str37Id]).toBe('str');
    // strength79 has no Option block — should not inherit from Next node
    expect(build.tree.attributeOverrides?.[str79Id]).toBeUndefined();

    const bannerlordId = findNodeIdBySid('1_0', 'AscendancyDuelist2Notable6');
    const crusadeId = findNodeIdBySid('1_0', 'AscendancyDuelist2Notable9');
    expect(build.tree.masteryEffects[bannerlordId]).toBe('44073'); // Bannerlord of the Vaal
    expect(build.tree.masteryEffects[crusadeId]).toBe('48839'); // Crusade of Justice
  });

  it('imports community-1_0-maa-sword-zh-tw.build (Duelist / Master at Arms, 162 passives, WS1/2, unique jewels, 49 gems, Charm1)', () => {
    const raw = readFixture('community-1_0-maa-sword-zh-tw.build');
    const { build, diagnostics } = importBuildFromPoe2BuildPlanner(raw);

    expect(build.classId).toBe('Duelist');
    expect(build.ascendancyId).toBe('Master at Arms');
    expect(diagnostics.treeVersion).toBe('1_0');
    expect(diagnostics.matchedPassives).toBe(162);
    expect(diagnostics.skippedPassives).toEqual([]);
    expect(build.tree.weaponSet1NodeIds.length).toBeGreaterThan(10);
    expect(build.tree.weaponSet2NodeIds.length).toBeGreaterThan(10);

    // Passive unique jewels socketed
    expect(diagnostics.socketedJewelCount).toBe(2);
    const jewelSlot1 = findNodeIdBySid('1_0', 'jewel_slot1986');
    const jewelSlot2 = findNodeIdBySid('1_0', 'jewel_slot1993_');
    expect(build.items[build.tree.socketedJewels![jewelSlot1]!]?.name).toBe('Heart of the Well');
    expect(build.items[build.tree.socketedJewels![jewelSlot2]!]?.name).toBe('Prism of Belief');

    // Multilingual zh-TW attribute overrides (力量 / 敏捷 / 智慧)
    expect(build.tree.attributeOverrides?.[findNodeIdBySid('1_0', 'strength16')]).toBe('str');
    expect(build.tree.attributeOverrides?.[findNodeIdBySid('1_0', 'attributes16')]).toBe('dex');
    expect(build.tree.attributeOverrides?.[findNodeIdBySid('1_0', 'strength36')]).toBe('int');

    // Multi-choice variant matched from zh-TW quoted granted skill (`選擇「沙丘之沙」`)
    const styleSel1 = findNodeIdBySid('1_0', 'AscendancyDuelist1StyleSelection1');
    expect(build.tree.masteryEffects[styleSel1]).toBe('52303');

    // 49/49 gems (10 active + 39 support), Chinese Lv/Q parsed
    expect(diagnostics.matchedSkills).toBe(10);
    expect(diagnostics.matchedSupports).toBe(39);
    expect(diagnostics.skippedGems).toEqual([]);
    expect(build.skills[0]?.gems[0]?.level).toBe(21);
    expect(build.skills[0]?.gems[0]?.quality).toBe(20);

    // Equipped uniques & Charm1 hints
    expect(diagnostics.equippedUniqueCount).toBe(4);
    expect(build.items[build.equipped['Body Armour']!]?.name).toBe('Cloak of Flame');
    expect(build.items[build.equipped['Ring 2']!]?.name).toBe("Berek's Grip");
    expect(build.items[build.equipped.Belt!]?.name).toBe('Mageblood');
    expect(build.items[build.equipped['Flask 2']!]?.name).toBe('Cradle of Blood');
    expect(build.notes).toContain('[Charm 1]');
    expect(build.notes).toContain('[Charm 2]');
  });

  it('imports mobalytics-0_5-coc-comet.build (auto-selects 0_5 tree, 0 skipped passives, WS1/2, uniques, Charm1 0..2)', () => {
    const raw = readFixture('mobalytics-0_5-coc-comet.build');
    const { build, diagnostics } = importBuildFromPoe2BuildPlanner(raw);

    expect(build.classId).toBe('Sorceress');
    expect(build.ascendancyId).toBe('Stormweaver');
    expect(diagnostics.treeVersion).toBe('0_5');
    // All 182 raw passive entries resolve cleanly on 0_5 (31 duplicate entries deduplicated -> 151 unique nodes)
    expect(diagnostics.skippedPassives).toEqual([]);
    expect(diagnostics.matchedPassives).toBe(151);
    expect(build.tree.weaponSet1NodeIds).toHaveLength(23);
    expect(build.tree.weaponSet2NodeIds).toHaveLength(23);

    // Uniques equipped
    expect(diagnostics.equippedUniqueCount).toBe(2);
    expect(build.items[build.equipped.Gloves!]?.name).toBe("Maligaro's Virtuosity");
    expect(build.items[build.equipped['Ring 1']!]?.name).toBe('Call of the Brotherhood');

    // Skills (including Meta Cast on Critical -> Comet payload inside support_skills)
    expect(diagnostics.matchedSkills).toBe(10);
    expect(diagnostics.matchedSupports).toBe(33);
    expect(diagnostics.skippedGems).toEqual([]);
    const cocGroup = build.skills.find((g) => g.gems[0]?.gemId === 'poe2_castoncriticalstrike');
    expect(cocGroup).toBeDefined();
    expect(cocGroup?.gems.some((g) => g.gemId === 'poe2_comet')).toBe(true);

    // Charm1 slot_x 0..2 handled
    expect(build.notes).toContain('[Charm 1]\nDousing Charm');
    expect(build.notes).toContain('[Charm 2]\nThawing Charm');
    expect(build.notes).toContain('[Charm 3]\nStone Charm');
  });

  it('imports minimal-skills-only.build cleanly without ascendancy or passives', () => {
    const raw = readFixture('minimal-skills-only.build');
    const { build, diagnostics } = importBuildFromPoe2BuildPlanner(raw);

    expect(build.classId).toBe('Warrior');
    expect(build.ascendancyId).toBe('');
    expect(diagnostics.matchedPassives).toBe(0);
    expect(diagnostics.skippedPassives).toEqual([]);
    expect(diagnostics.matchedSkills).toBe(18);
    expect(diagnostics.matchedSupports).toBe(204);
    expect(diagnostics.skippedGems).toEqual([]);
    expect(diagnostics.warnings.length).toBeGreaterThan(0);
    expect(build.skills).toHaveLength(18);
  });

  it('handles UTF-8 BOM and multi-stage level_interval filtering', () => {
    const multiStage: Poe2BuildPlannerFile = {
      name: 'Campaign Multi-Stage',
      ascendancy: 'Warrior1',
      passives: [
        { id: 'melee17', level_interval: [1, 30] },
        { id: 'melee18', level_interval: [1, 30] },
        { id: 'melee17', level_interval: [31, 90] },
        { id: 'melee25', level_interval: [31, 90] },
        { id: 'melee44', level_interval: [31, 90] },
      ],
      skills: [
        { id: 'Metadata/Items/Gems/SkillGemEarthquake', level_interval: [1, 30] },
        {
          id: 'Metadata/Items/Gems/SkillGemBoneshatter',
          level_interval: [31, 90],
          support_skills: [
            { id: 'Metadata/Items/Gems/SupportGemAftershock', level_interval: [1, 30] },
            { id: 'Metadata/Items/Gems/SupportGemFastForward', level_interval: [31, 90] },
          ],
        },
      ],
    };

    const withBom = `\uFEFF${JSON.stringify(multiStage)}`;

    // Default selects highest stage (effectiveLevel = 90)
    const late = importBuildFromPoe2BuildPlanner(withBom);
    expect(late.build.level).toBe(90);
    expect(late.diagnostics.matchedPassives).toBe(3);
    expect(late.diagnostics.matchedSkills).toBe(1);
    expect(late.diagnostics.matchedSupports).toBe(1);

    // Explicit targetLevel = 15 selects early stage
    const early = importBuildFromPoe2BuildPlanner(withBom, { targetLevel: 15 });
    expect(early.build.level).toBe(15);
    expect(early.diagnostics.matchedPassives).toBe(2);
    expect(early.diagnostics.matchedSkills).toBe(1);
    expect(early.diagnostics.matchedSupports).toBe(0);
  });
});

describe('Export whitelist, edge cases, and lossless round-trip', () => {
  function createSyntheticPoe2Build(): Build {
    const tree = getTreeForGame('poe2', '1_0');
    const startId = tree.classStartNodeIds.Duelist!;
    const shared1 = findNodeIdBySid('1_0', 'projectiles18');
    const sharedAttr = findNodeIdBySid('1_0', 'strength17');
    const ws1Node = findNodeIdBySid('1_0', 'area_attacks12');
    const ws2Node = findNodeIdBySid('1_0', 'stun_threshold31');
    const ws3Node = findNodeIdBySid('1_0', 'warcries21');
    const jewelNode = findNodeIdBySid('1_0', 'jewel_slot1986');
    const bannerlordNode = findNodeIdBySid('1_0', 'AscendancyDuelist2Notable6');

    const rareWeapon: Item = {
      id: 'item_w1',
      name: 'Doom {Cleaver}',
      baseName: 'Claymore',
      rarity: 'RARE',
      slotType: 'Weapon 1',
      quality: 20,
      runes: ['Iron Rune'],
      implicits: ['{implicit}25% increased Melee Strike Range'],
      explicits: ['{crafted}120% increased Physical Damage', 'Adds {10} to 20 Fire Damage'],
    };
    const uniqueBody: Item = {
      id: 'item_body',
      name: 'The Fallen Formation',
      baseName: 'Lamellar Mail',
      rarity: 'UNIQUE',
      slotType: 'Body Armour',
      quality: 20,
      implicits: [],
      explicits: ['+60 to Spirit'],
    };
    const uniqueJewel: Item = {
      id: 'item_jewel',
      name: 'Heart of the Well',
      baseName: 'Diamond',
      rarity: 'UNIQUE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['Gain 13% of Damage as Extra Fire Damage'],
    };
    const flask1: Item = {
      id: 'item_f1',
      name: 'Ultimate Life Flask',
      baseName: 'Ultimate Life Flask',
      rarity: 'MAGIC',
      slotType: 'Flask 1',
      quality: 20,
      implicits: [],
      explicits: ['20% of Recovery applied Instantly'],
    };
    const flask2: Item = {
      id: 'item_f2',
      name: 'Ultimate Mana Flask',
      baseName: 'Ultimate Mana Flask',
      rarity: 'MAGIC',
      slotType: 'Flask 2',
      quality: 0,
      implicits: [],
      explicits: [],
    };
    const charm1: Item = {
      id: 'item_c1',
      name: 'Thawing Charm',
      baseName: 'Thawing Charm',
      rarity: 'MAGIC',
      slotType: 'Charm 1',
      quality: 0,
      implicits: [],
      explicits: ['Immune to Freeze'],
    };
    const charm2: Item = {
      id: 'item_c2',
      name: 'Stone Charm',
      baseName: 'Stone Charm',
      rarity: 'NORMAL',
      slotType: 'Charm 2',
      quality: 0,
      implicits: [],
      explicits: [],
    };
    const charm3: Item = {
      id: 'item_c3',
      name: 'Golden Charm',
      baseName: 'Golden Charm',
      rarity: 'MAGIC',
      slotType: 'Charm 3',
      quality: 0,
      implicits: [],
      explicits: [],
    };

    const sparkGem = getGemById('poe2', 'poe2_spark', '1_0')!;
    const brutalitySup = getGemById('poe2', 'SupportGemBrutalityTwo', '1_0')!;
    const rapidAttacksSup = getGemById('poe2', 'SupportGemMartialTempoTwo', '1_0')!;

    return {
      id: 'synth_poe2',
      name: 'Synthetic Knight: Set 1/2/3',
      game: 'poe2',
      level: 95,
      classId: 'Duelist',
      ascendancyId: 'Knight',
      activeWeaponSet: 1,
      tree: {
        title: 'Main',
        treeVersion: '1_0',
        allocatedNodeIds: [startId, shared1, sharedAttr, jewelNode, bannerlordNode, 65537],
        weaponSet1NodeIds: [ws1Node],
        weaponSet2NodeIds: [ws2Node],
        weaponSet3NodeIds: [ws3Node],
        allocationOrder: [shared1, sharedAttr, ws1Node, ws2Node, ws3Node, jewelNode],
        ascendancyAllocationOrder: [bannerlordNode],
        masteryEffects: { [bannerlordNode]: '44073' },
        attributeOverrides: { [sharedAttr]: 'int' },
        socketedJewels: { [jewelNode]: uniqueJewel.id },
      },
      skills: [
        {
          id: 'sg_1',
          label: 'Main',
          enabled: true,
          weaponSets: [1, 2, 3],
          gems: [
            { instanceId: 'g1', gemId: sparkGem.id, level: 21, quality: 20, enabled: true },
            { instanceId: 'g2', gemId: brutalitySup.id, level: 1, quality: 0, enabled: true },
            { instanceId: 'g3', gemId: rapidAttacksSup.id, level: 20, quality: 10, enabled: true },
          ],
        },
        {
          id: 'sg_nogid',
          label: 'Granted Without GameId',
          enabled: true,
          weaponSets: [1, 2, 3],
          gems: [
            { instanceId: 'g4', gemId: 'poe2_unloadammoplayer', level: 20, quality: 0, enabled: true },
          ],
        },
      ],
      mainSkillGroupId: 'sg_1',
      items: {
        [rareWeapon.id]: rareWeapon,
        [uniqueBody.id]: uniqueBody,
        [uniqueJewel.id]: uniqueJewel,
        [flask1.id]: flask1,
        [flask2.id]: flask2,
        [charm1.id]: charm1,
        [charm2.id]: charm2,
        [charm3.id]: charm3,
      },
      equipped: {
        'Weapon 1': rareWeapon.id,
        'Body Armour': uniqueBody.id,
        'Flask 1': flask1.id,
        'Flask 2': flask2.id,
        'Charm 1': charm1.id,
        'Charm 2': charm2.id,
        'Charm 3': charm3.id,
      },
      config: createDefaultConfig(),
      notes: '',
    };
  }

  it('rejects PoE 1 builds with a clear error', () => {
    const poe1Build: Build = {
      ...createSyntheticPoe2Build(),
      game: 'poe1',
    };
    expect(() => exportBuildToPoe2BuildPlanner(poe1Build)).toThrow(/Path of Exile 2/i);
  });

  it('exports Weapon Sets 1/2/3, Flask1+Charms (never Trinket1), uniques, stripped braces, link, shorthand supports, and passes whitelist', () => {
    const build = createSyntheticPoe2Build();
    const exported = exportBuildToPoe2BuildPlanner(build, {
      author: 'WebPoB Tester',
      link: 'https://example.test/build/123',
      description: 'Endgame showcase',
      locale: 'en',
    });

    assertExportWhitelist(exported.file, tree10SidSet);

    expect(exported.filename).toBe('Synthetic Knight- Set 1-2-3.build');
    expect(exported.file.ascendancy).toBe('Duelist2');
    expect(exported.file.author).toBe('WebPoB Tester');
    expect(exported.file.link).toBe('https://example.test/build/123');
    expect(exported.file.description).toBe('Endgame showcase');
    expect(exported.json.startsWith('\uFEFF')).toBe(false);
    expect(exported.json.endsWith('\n')).toBe(true);

    // Class start silently skipped; synthetic cluster node (65537) counted in skippedPassives
    expect(exported.stats.passiveCount).toBe(7);
    expect(exported.stats.skippedPassives).toBe(1);

    const byId = new Map(
      (exported.file.passives ?? []).map((p) => (typeof p === 'string' ? [p, { id: p }] : [p.id, p])),
    );
    expect(byId.get('projectiles18')?.weapon_set).toBeUndefined();
    expect(byId.get('area_attacks12')?.weapon_set).toBe(1);
    expect(byId.get('stun_threshold31')?.weapon_set).toBe(2);
    expect(byId.get('warcries21')?.weapon_set).toBe(3);
    expect(byId.get('strength17')?.additional_text).toBe('Allocate Intelligence');
    expect(byId.get('jewel_slot1986')?.unique_name).toBe('Heart of the Well');
    expect(byId.get('AscendancyDuelist2Notable6')?.additional_text).toBe(
      'Option: <blue>{Bannerlord of the Vaal}',
    );

    // Support default Lv1 Q0 emits bare string shorthand; non-default emits object with exact GGG BaseItemTypes.Id
    expect(exported.stats.skillCount).toBe(1);
    expect(exported.stats.supportCount).toBe(2);
    expect(exported.stats.skippedGems).toBe(1);
    const skill0 = exported.file.skills?.[0];
    expect(typeof skill0).toBe('object');
    if (typeof skill0 === 'object') {
      expect(skill0.id).toBe('Metadata/Items/Gems/SkillGemSpark');
      expect(skill0.additional_text).toBe('Level 21, 20% Quality');
      expect(skill0.support_skills?.[0]).toBe('Metadata/Items/Gems/SupportGemBrutalityTwo');
      expect(skill0.support_skills?.[1]).toEqual({
        id: 'Metadata/Items/Gems/SupportGemMartialTempoTwo',
        additional_text: 'Level 20, 10% Quality',
      });
    }

    // Flasks & Charms export strictly as Flask1 slot_x 0..4 (NEVER Trinket1)
    const slots = exported.file.inventory_slots ?? [];
    expect(exported.stats.slotCount).toBe(7);
    const flaskSlots = slots.filter((s) => s.inventory_id === 'Flask1');
    expect(flaskSlots.map((s) => s.slot_x)).toEqual([0, 1, 2, 3, 4]);
    expect(slots.some((s) => s.inventory_id === 'Trinket1')).toBe(false);

    // Raw braces stripped from custom mods before wrapping in GGG tags
    const weaponSlot = slots.find((s) => s.inventory_id === 'Weapon1');
    expect(weaponSlot?.additional_text).toBeDefined();
    expect(weaponSlot?.additional_text).toContain('<gold>{Doom Cleaver (Claymore)}');
    const strippedWeapon = stripPoe2BuildPlannerMarkup(weaponSlot!.additional_text!);
    expect(strippedWeapon).not.toMatch(/[{}]/);
    expect(strippedWeapon).toContain('25% increased Melee Strike Range');
    expect(strippedWeapon).not.toContain('implicit');
    expect(strippedWeapon).toContain('120% increased Physical Damage');
    expect(strippedWeapon).toContain('Adds 10 to 20 Fire Damage');
    expect(strippedWeapon).not.toContain('crafted');

    // Unique body has unique_name
    const bodySlot = slots.find((s) => s.inventory_id === 'BodyArmour1');
    expect(bodySlot?.unique_name).toBe('The Fallen Formation');
  });

  it('supports includeItemHints: false, swap/set-3 weapon & Ring 3 slots, mainActiveSkillIndex, and disabled groups/gems', () => {
    const base = createSyntheticPoe2Build();
    const cometGem = getGemById('poe2', 'poe2_comet', '1_0')!;
    const sparkGem = getGemById('poe2', 'poe2_spark', '1_0')!;
    const brutalitySup = getGemById('poe2', 'SupportGemBrutalityTwo', '1_0')!;

    const ring3: Item = {
      id: 'item_r3',
      name: 'Call of the Brotherhood',
      baseName: 'Topaz Ring',
      rarity: 'UNIQUE',
      slotType: 'Ring 3',
      quality: 0,
      implicits: [],
      explicits: [],
    };
    const swapWeapon: Item = {
      id: 'item_w2swap',
      name: 'Swap Shield',
      baseName: 'Tower Shield',
      rarity: 'RARE',
      slotType: 'Weapon 2 Swap',
      quality: 0,
      implicits: [],
      explicits: [],
    };
    const set3Weapon: Item = {
      id: 'item_w1set3',
      name: 'Set 3 Sword',
      baseName: 'Claymore',
      rarity: 'RARE',
      slotType: 'Weapon 1 Set 3',
      quality: 0,
      implicits: [],
      explicits: [],
    };

    const customBuild: Build = {
      ...base,
      items: {
        ...base.items,
        [ring3.id]: ring3,
        [swapWeapon.id]: swapWeapon,
        [set3Weapon.id]: set3Weapon,
      },
      equipped: {
        'Ring 3': ring3.id,
        'Weapon 2 Swap': swapWeapon.id,
        'Weapon 1 Set 3': set3Weapon.id,
      },
      skills: [
        {
          id: 'sg_multi',
          label: 'Multi Active',
          enabled: true,
          mainActiveSkillIndex: 2,
          weaponSets: [1, 2, 3],
          gems: [
            { instanceId: 'a1', gemId: sparkGem.id, level: 20, quality: 0, enabled: true },
            { instanceId: 'a2', gemId: cometGem.id, level: 19, quality: 5, enabled: true },
            { instanceId: 's_off', gemId: brutalitySup.id, level: 20, quality: 0, enabled: false },
          ],
        },
        {
          id: 'sg_disabled',
          label: 'Disabled Group',
          enabled: false,
          weaponSets: [1, 2, 3],
          gems: [{ instanceId: 'd1', gemId: sparkGem.id, level: 20, quality: 0, enabled: true }],
        },
      ],
    };

    const noHints = exportBuildToPoe2BuildPlanner(customBuild, { includeItemHints: false });
    expect(noHints.file.inventory_slots).toBeUndefined();
    expect(noHints.stats.slotCount).toBe(0);
    expect(noHints.stats.skillCount).toBe(1);
    expect(noHints.stats.supportCount).toBe(0);
    expect(noHints.file.skills?.[0]).toEqual({
      id: cometGem.gameId,
      additional_text: 'Level 19, 5% Quality',
    });

    const withHints = exportBuildToPoe2BuildPlanner(customBuild, { includeItemHints: true });
    const invIds = (withHints.file.inventory_slots ?? []).map((s) => s.inventory_id);
    expect(invIds).toEqual(['Offhand2', 'Weapon3', 'Ring3']);
    const reimported = importBuildFromPoe2BuildPlanner(withHints.json);
    expect(reimported.build.items[reimported.build.equipped['Ring 3']!]?.name).toBe(
      'Call of the Brotherhood',
    );
    expect(reimported.build.notes).toContain('[Weapon 2 Swap]');
    expect(reimported.build.notes).toContain('[Weapon 1 Set 3]');
  });

  it('infers class/ascendancy when omitted and reports skipped passives, skipped gems, and Flask2 cleanly', () => {
    const fromAscNodes = importBuildFromPoe2BuildPlanner({
      name: 'Ascendancy Inferred',
      passives: ['melee17', 'AscendancyWarrior1Small3', 'AscendancyWarrior1Notable4', 'nonexistent_node_xyz'],
      skills: [
        {
          id: 'Metadata/Items/Gems/SkillGemEarthquake',
          support_skills: ['Metadata/Items/Gems/SupportGemDoesNotExist'],
        },
        {
          id: 'Metadata/Items/Gems/SkillGemDoesNotExist',
          support_skills: ['Metadata/Items/Gems/SupportGemAftershock'],
        },
      ],
      inventory_slots: [
        { inventory_id: 'Flask2', additional_text: 'Mana Flask Hint' },
      ],
    });
    expect(fromAscNodes.build.classId).toBe('Warrior');
    expect(fromAscNodes.build.ascendancyId).toBe('Titan');
    expect(fromAscNodes.diagnostics.matchedPassives).toBe(3);
    expect(fromAscNodes.diagnostics.skippedPassives).toEqual(['nonexistent_node_xyz']);
    expect(fromAscNodes.diagnostics.skippedGems).toEqual([
      {
        name: 'SupportGemDoesNotExist',
        kind: 'support',
        parentSkillName: 'Earthquake',
      },
      {
        name: 'SkillGemDoesNotExist',
        kind: 'active',
        skippedSupportCount: 1,
      },
    ]);
    expect(fromAscNodes.build.notes).toContain('[Flask 2]\nMana Flask Hint');

    // Class inferred from start-node adjacency when ascendancy & ascendancy nodes are both omitted
    const tree10 = getTreeForGame('poe2', '1_0');
    const warriorStartId = tree10.classStartNodeIds.Warrior!;
    const adjSid = tree10.nodes[warriorStartId]!.adjacent
      .map((id) => tree10.nodes[id]?.stringId)
      .find((sid): sid is string => Boolean(sid));
    expect(adjSid).toBeDefined();
    const fromAdj = importBuildFromPoe2BuildPlanner({
      name: 'Start Adjacency Inferred',
      passives: [adjSid!],
    });
    expect(fromAdj.build.classId).toBe('Warrior');
    expect(fromAdj.build.ascendancyId).toBe('');
  });

  it('round-trips synthetic build across EN, zh-CN, and zh-TW locales without data loss', () => {
    const original = createSyntheticPoe2Build();
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const exported = exportBuildToPoe2BuildPlanner(original, {
        link: 'https://example.test/roundtrip',
        locale,
      });
      assertExportWhitelist(exported.file, tree10SidSet);

      // Verify localized item/jewel mods, option prefixes, and gem Lv/Q labels in zh-CN & zh-TW
      const exportedSkill0 = exported.file.skills?.[0];
      const exportedBodySlot = exported.file.inventory_slots?.find((s) => s.inventory_id === 'BodyArmour1');
      const exportedBannerNode = (exported.file.passives ?? []).find(
        (p) => typeof p === 'object' && p.id === 'AscendancyDuelist2Notable6',
      );
      if (locale === 'zh-CN') {
        expect(typeof exportedSkill0 === 'object' ? exportedSkill0.additional_text : '').toBe('21级 · 20%品质');
        expect(exportedBodySlot?.additional_text).toContain('精魂');
        expect(typeof exportedBannerNode === 'object' ? exportedBannerNode.additional_text : '').toMatch(/^选项：<blue>\{/);
      } else if (locale === 'zh-TW') {
        expect(typeof exportedSkill0 === 'object' ? exportedSkill0.additional_text : '').toBe('21級 · 20%品質');
        expect(exportedBodySlot?.additional_text).toContain('精魂');
        expect(typeof exportedBannerNode === 'object' ? exportedBannerNode.additional_text : '').toMatch(/^選項：<blue>\{/);
      } else {
        expect(typeof exportedSkill0 === 'object' ? exportedSkill0.additional_text : '').toBe('Level 21, 20% Quality');
        expect(exportedBodySlot?.additional_text).toContain('+60 to Spirit');
        expect(typeof exportedBannerNode === 'object' ? exportedBannerNode.additional_text : '').toMatch(/^Option: <blue>\{/);
      }

      const reimported = importBuildFromPoe2BuildPlanner(exported.json);
      expect(reimported.build.classId).toBe('Duelist');
      expect(reimported.build.ascendancyId).toBe('Knight');
      expect(reimported.diagnostics.skippedPassives).toEqual([]);
      expect(reimported.diagnostics.skippedGems).toEqual([]);

      // Weapon sets 1, 2, 3 preserved
      expect(reimported.build.tree.weaponSet1NodeIds).toEqual(original.tree.weaponSet1NodeIds);
      expect(reimported.build.tree.weaponSet2NodeIds).toEqual(original.tree.weaponSet2NodeIds);
      expect(reimported.build.tree.weaponSet3NodeIds).toEqual(original.tree.weaponSet3NodeIds);

      // Attribute overrides, variant effects, and unique jewels preserved in all 3 locales
      expect(reimported.build.tree.attributeOverrides).toEqual(original.tree.attributeOverrides);
      expect(reimported.build.tree.masteryEffects).toEqual(original.tree.masteryEffects);
      const jewelNode = findNodeIdBySid('1_0', 'jewel_slot1986');
      expect(reimported.build.items[reimported.build.tree.socketedJewels![jewelNode]!]?.name).toBe(
        'Heart of the Well',
      );

      // Skills & equipped uniques preserved
      expect(reimported.build.skills).toHaveLength(1);
      expect(reimported.build.skills[0]?.gems.map((g) => [g.gemId, g.level, g.quality])).toEqual([
        ['poe2_spark', 21, 20],
        [getGemById('poe2', 'SupportGemBrutalityTwo', '1_0')!.id, 1, 0],
        [getGemById('poe2', 'SupportGemMartialTempoTwo', '1_0')!.id, 20, 10],
      ]);
      expect(reimported.build.items[reimported.build.equipped['Body Armour']!]?.name).toBe(
        'The Fallen Formation',
      );
      expect(reimported.build.notes).toContain('Link: https://example.test/roundtrip');
    }
  });

  it('re-exports every real fixture build with 100% whitelist compliance and clean round-trip', () => {
    const cases: Array<{ file: string; sidSet: () => ReadonlySet<string> }> = [
      { file: 'ggg-official-titan.build', sidSet: () => tree10SidSet },
      { file: 'maxroll-1_0-luminary-snapshot.build', sidSet: () => tree10SidSet },
      { file: 'maxroll-1_0-knight-leveling.build', sidSet: () => tree10SidSet },
      { file: 'community-1_0-maa-sword-zh-tw.build', sidSet: () => tree10SidSet },
      { file: 'mobalytics-0_5-coc-comet.build', sidSet: () => tree05SidSet },
      { file: 'minimal-skills-only.build', sidSet: () => tree10SidSet },
    ];

    for (const { file, sidSet } of cases) {
      const firstImport = importBuildFromPoe2BuildPlanner(readFixture(file));
      const exported = exportBuildToPoe2BuildPlanner(firstImport.build);
      assertExportWhitelist(exported.file, sidSet());

      const secondImport = importBuildFromPoe2BuildPlanner(exported.json);
      expect(secondImport.build.classId, file).toBe(firstImport.build.classId);
      expect(secondImport.build.ascendancyId, file).toBe(firstImport.build.ascendancyId);
      expect(secondImport.diagnostics.treeVersion, file).toBe(firstImport.diagnostics.treeVersion);
      expect(secondImport.diagnostics.skippedPassives, file).toEqual([]);
      expect(secondImport.diagnostics.skippedGems, file).toEqual([]);
      expect(secondImport.build.tree.weaponSet1NodeIds, file).toEqual(
        firstImport.build.tree.weaponSet1NodeIds,
      );
      expect(secondImport.build.tree.weaponSet2NodeIds, file).toEqual(
        firstImport.build.tree.weaponSet2NodeIds,
      );
      expect(secondImport.build.tree.attributeOverrides, file).toEqual(
        firstImport.build.tree.attributeOverrides,
      );
      expect(secondImport.build.tree.masteryEffects, file).toEqual(
        firstImport.build.tree.masteryEffects,
      );
      expect(secondImport.diagnostics.equippedUniqueCount, file).toBe(
        firstImport.diagnostics.equippedUniqueCount,
      );
      expect(secondImport.diagnostics.socketedJewelCount, file).toBe(
        firstImport.diagnostics.socketedJewelCount,
      );
      expect(secondImport.diagnostics.matchedSkills, file).toBe(firstImport.diagnostics.matchedSkills);
      expect(secondImport.diagnostics.matchedSupports, file).toBe(
        firstImport.diagnostics.matchedSupports,
      );
    }
  });

  it('resolves and exports exact real GGG BaseItemTypes.Id paths (non-tautological P0 regression)', () => {
    const cases: Array<{ gggId: string; expectedEn: string; expectedCat: 'active' | 'support' }> = [
      { gggId: 'Metadata/Items/Gems/SupportGemBrutalityTwo', expectedEn: 'Brutality II', expectedCat: 'support' },
      { gggId: 'Metadata/Items/Gems/SupportGemBrutalityThree', expectedEn: 'Pure Brutality', expectedCat: 'support' },
      { gggId: 'Metadata/Items/Gems/SupportGemMartialTempoTwo', expectedEn: 'Rapid Attacks II', expectedCat: 'support' },
      { gggId: 'Metadata/Items/Gems/SupportGemFastForward', expectedEn: 'Compressed Duration I', expectedCat: 'support' },
      { gggId: 'Metadata/Items/Gem/SkillGemCyclone', expectedEn: 'Cyclone', expectedCat: 'active' },
      { gggId: 'Metadata/Items/Gems/SkillGemInfernalCry', expectedEn: 'Infernal Cry', expectedCat: 'active' },
      { gggId: 'Metadata/Items/Gems/SkillGemCastOnCritical', expectedEn: 'Cast on Critical', expectedCat: 'active' },
      { gggId: 'Metadata/Items/Gems/SkillGemArtilleryBallista', expectedEn: 'Siege Ballista', expectedCat: 'active' },
      { gggId: 'Metadata/Items/Gems/SkillGemRipwireBallista', expectedEn: 'Artillery Ballista', expectedCat: 'active' },
      { gggId: 'Metadata/Items/Gems/SkillGemSkeletalSniper', expectedEn: 'Skeletal Sniper', expectedCat: 'active' },
      { gggId: 'Metadata/Items/Gems/SupportGemElementalPenetration', expectedEn: 'Elemental Penetration', expectedCat: 'support' },
      { gggId: 'Metadata/Items/Gems/SupportGemUnleash', expectedEn: 'Unleash', expectedCat: 'support' },
      { gggId: 'Metadata/Items/Gem/SupportGemTireless', expectedEn: 'Tireless', expectedCat: 'support' },
      { gggId: 'Metadata/Items/Gem/SupportGemRagingCry', expectedEn: 'Raging Cry', expectedCat: 'support' },
    ];

    for (const c of cases) {
      const resolved = getGemById('poe2', c.gggId, '1_0');
      expect(resolved, c.gggId).toBeDefined();
      expect(resolved?.name.en, c.gggId).toBe(c.expectedEn);
      expect(resolved?.category, c.gggId).toBe(c.expectedCat);
      expect(resolved?.gameId, c.gggId).toBe(c.gggId);
    }

    // Verify re-exporting Maxroll 1.0 fixture preserves real GGG BaseItemTypes.Id paths
    const maxrollImported = importBuildFromPoe2BuildPlanner(
      readFixture('maxroll-1_0-luminary-snapshot.build'),
    );
    const maxrollExported = exportBuildToPoe2BuildPlanner(maxrollImported.build);
    const exportedIds = new Set<string>();
    for (const s of maxrollExported.file.skills ?? []) {
      const sid = typeof s === 'string' ? s : s.id;
      exportedIds.add(sid);
      if (typeof s === 'object' && s.support_skills) {
        for (const sup of s.support_skills) {
          exportedIds.add(typeof sup === 'string' ? sup : sup.id);
        }
      }
    }
    expect(exportedIds.has('Metadata/Items/Gem/SkillGemMountedCharge')).toBe(true);
    expect(exportedIds.has('Metadata/Items/Gems/SupportGemBrutalityTwo')).toBe(true);
    expect(exportedIds.has('Metadata/Items/Gems/SupportGemMartialTempoTwo')).toBe(true);
    expect(exportedIds.has('Metadata/Items/Gem/SupportGemInhibitor')).toBe(true);
    expect(exportedIds.has('Metadata/Items/Gem/SupportGemVoranasSiege')).toBe(true);
  });

  it('rejects non-.build JSON payloads strictly without SyntaxError misclassification (P1 #2/#3)', () => {
    const invalidPayloads = [
      '{}',
      '[]',
      JSON.stringify({ name: 'webpob', version: '0.9.51', scripts: { test: 'vitest' } }),
      JSON.stringify({ name: 'Hero', skills: [] }),
      JSON.stringify({ name: 'John', skills: ['TypeScript'] }),
      JSON.stringify({
        name: 'OAuthChar',
        equipment: [],
        passives: { hashes: [101] },
        skills: [{ id: 'hex', baseType: 'Spark', socketedItems: [] }],
      }),
    ];

    for (const payload of invalidPayloads) {
      expect(() => importBuildFromPoe2BuildPlanner(payload)).toThrow(/Unrecognized PoE 2 BuildPlanner/i);
      try {
        importBuildFromPoe2BuildPlanner(payload);
      } catch (err) {
        expect(err).not.toBeInstanceOf(SyntaxError);
        expect((err as Error).message).not.toMatch(/JSON/i);
      }
    }

    // Malformed JSON throws SyntaxError
    try {
      importBuildFromPoe2BuildPlanner('{invalid');
      expect.unreachable('expected SyntaxError');
    } catch (err) {
      expect(err).toBeInstanceOf(SyntaxError);
    }
  });

  it('emits trilingual localized warnings with zero English bleed in zh-CN / zh-TW (P1 #4)', () => {
    const res = importBuildFromPoe2BuildPlanner({
      name: 'Warning Audit',
      skills: ['Metadata/Items/Gems/SkillGemEarthquake'],
      passives: [{ id: 'jewel_slot1986', unique_name: 'Imaginary Jewel XYZ' }],
      inventory_slots: [
        { inventory_id: 'UnknownSlot99', slot_x: 1 },
        { inventory_id: 'BodyArmour1', unique_name: 'Imaginary Armour XYZ' },
      ],
    });
    expect(res.diagnostics.warnings.map((w) => w.code)).toEqual([
      'ascendancy_defaulted',
      'unknown_unique_jewel',
      'unknown_inventory_slot',
      'unknown_unique_item',
    ]);
    for (const warning of res.diagnostics.warnings) {
      expect(warning.message.en.length).toBeGreaterThan(10);
      expect(warning.message.zh).toMatch(/[\u4e00-\u9fff]/);
      expect(warning.message.zhTw).toMatch(/[\u4e00-\u9fff]/);
      expect(warning.message.zh).not.toMatch(/Ascendancy|defaulted|Body Armour|Unrecognized/i);
      expect(warning.message.zhTw).not.toMatch(/Ascendancy|defaulted|Body Armour|Unrecognized/i);
    }
  });

  it('applies unified effectiveLevel across sections, 0-based Trinket1 indexing, Chinese unique normalization, and non-zero Meta gem index (P2 #5/#7/#8)', () => {
    // P2 #5: Expired level 1-30 support (only support on that skill) MUST be filtered out at unified level 90
    const unified = importBuildFromPoe2BuildPlanner({
      name: 'Unified Interval',
      ascendancy: 'Warrior1',
      passives: [{ id: 'melee17', level_interval: [1, 90] }],
      skills: [
        {
          id: 'Metadata/Items/Gems/SkillGemEarthquake',
          level_interval: [1, 90],
          support_skills: [
            { id: 'Metadata/Items/Gems/SupportGemAftershock', level_interval: [1, 30] },
          ],
        },
      ],
    });
    expect(unified.build.level).toBe(90);
    expect(unified.diagnostics.matchedSkills).toBe(1);
    expect(unified.diagnostics.matchedSupports).toBe(0);

    // P2 #7: 0-based Trinket1 (slot_x 0, 1, 2) maps cleanly to Charm 1, Charm 2, Charm 3 without colliding x=2
    const zeroTrinkets = importBuildFromPoe2BuildPlanner({
      name: 'Zero-Based Trinkets',
      ascendancy: 'Warrior1',
      inventory_slots: [
        { inventory_id: 'Trinket1', slot_x: 0, additional_text: 'Alpha Charm' },
        { inventory_id: 'Trinket1', slot_x: 1, additional_text: 'Beta Charm' },
        { inventory_id: 'Trinket1', slot_x: 2, additional_text: 'Gamma Charm' },
      ],
    });
    expect(zeroTrinkets.build.notes).toContain('[Charm 1]\nAlpha Charm');
    expect(zeroTrinkets.build.notes).toContain('[Charm 2]\nBeta Charm');
    expect(zeroTrinkets.build.notes).toContain('[Charm 3]\nGamma Charm');

    // P2 #8: Chinese unique name normalized to EN on export + Meta gem at index 1 still becomes primary skill
    const base = createSyntheticPoe2Build();
    const zhUnique: Item = {
      id: 'item_zh_unique',
      name: '烈炎之袍',
      baseName: '丝绸之衣',
      rarity: 'UNIQUE',
      slotType: 'Body Armour',
      quality: 20,
      implicits: [],
      explicits: [],
    };
    const comet = getGemById('poe2', 'poe2_comet', '1_0')!;
    const coc = getGemById('poe2', 'Metadata/Items/Gems/SkillGemCastOnCritical', '1_0')!;
    const metaBuild: Build = {
      ...base,
      items: { ...base.items, [zhUnique.id]: zhUnique },
      equipped: { 'Body Armour': zhUnique.id },
      skills: [
        {
          id: 'sg_meta_second',
          label: 'Meta Second',
          enabled: true,
          weaponSets: [1, 2, 3],
          gems: [
            { instanceId: 'm0', gemId: comet.id, level: 20, quality: 0, enabled: true },
            { instanceId: 'm1', gemId: coc.id, level: 20, quality: 20, enabled: true },
          ],
        },
      ],
    };
    const exported = exportBuildToPoe2BuildPlanner(metaBuild);
    const bodySlot = exported.file.inventory_slots?.find((s) => s.inventory_id === 'BodyArmour1');
    expect(bodySlot?.unique_name).toBe('Cloak of Flame');
    const metaSkill = exported.file.skills?.[0];
    expect(typeof metaSkill).toBe('object');
    if (typeof metaSkill === 'object') {
      expect(metaSkill.id).toBe('Metadata/Items/Gems/SkillGemCastOnCritical');
      expect(metaSkill.support_skills).toEqual([
        { id: 'Metadata/Items/Gems/SkillGemComet', additional_text: 'Level 20' },
      ]);
    }
  });
});

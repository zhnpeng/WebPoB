import { localizedCases, locales, pasteBuild, registerLocalizedItems, shards } from '../../../../packages/calc/src/localizedOracleFixtures';
import { registerOracleData } from '../../../../packages/calc/src/oracleTestFixtures';
import { getTreeForGame } from '@webpob/data';
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { calculateBuild } from '@webpob/calc';
import type { Build, PassiveTreeData } from '@webpob/core';
import {
  createEmptyBuild,
  hydrateCompactTree,
  registerBaseItems,
  registerGemsData,
  registerTreeData,
  registerUniques,
  type CompactBaseItemsPayload,
  type CompactGemsPayload,
  type CompactTreePayload,
  type CompactUniquesPayload,
} from '@webpob/data';
import { DefenceMitigationPanel } from '../components/DefenceMitigationPanel';
import {
  buildPassiveNodeNameMap,
  classifyBreakdownSourceCategory,
  localizeBreakdownSource,
  localizeBreakdownValue,
  localizeItemNameIfKnown,
  localizePassiveNodeName,
  localizeTreeStatLine,
  type BreakdownSourceContext,
} from './breakdownSourceLabel';
import { getDisabledPoe2Flasks, hasPoe2LifeManaFlaskAnySlot } from './poe2/poe2FlaskSlots';

const dataDir = fileURLToPath(new URL('../../public/data', import.meta.url));

let poe2TreeV1: PassiveTreeData;

function buildIssue40Poe2Build(): Build {
  const build = createEmptyBuild('poe2');
  build.classId = 'Shadow';
  build.ascendancyId = 'Infiltrator';
  build.tree.treeVersion = '1_0';
  build.tree.socketedJewels = {
    10001: 'jewel-sapphire',
    10002: 'jewel-emerald',
    10003: 'jewel-ruby',
  };
  build.items = {
    'jewel-sapphire': {
      id: 'jewel-sapphire',
      name: 'Chimeric Vessel',
      baseName: 'Sapphire',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['12% increased Maximum Energy Shield'],
    },
    'jewel-emerald': {
      id: 'jewel-emerald',
      name: 'Plague Splinter',
      baseName: 'Emerald',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['10% increased Attack Speed with Bows'],
    },
    'jewel-ruby': {
      id: 'jewel-ruby',
      name: 'Chimeric Stone',
      baseName: 'Ruby',
      rarity: 'RARE',
      slotType: 'Any',
      quality: 0,
      implicits: [],
      explicits: ['15% increased Armour'],
    },
    'body-gale-skin': {
      id: 'body-gale-skin',
      name: 'Gale Skin',
      baseName: 'Slipstrike Vest',
      rarity: 'RARE',
      slotType: 'Body Armour',
      quality: 20,
      implicits: [],
      explicits: ['+120 to maximum Life'],
    },
    'quiver-cadiro': {
      id: 'quiver-cadiro',
      name: "Cadiro's Gambit",
      baseName: 'Primed Quiver',
      rarity: 'UNIQUE',
      slotType: 'Weapon 2',
      quality: 0,
      implicits: ['8% increased Attack Speed'],
      explicits: [],
    },
    'charm-nascent': {
      id: 'charm-nascent',
      name: 'Nascent Hope',
      baseName: 'Thawing Charm',
      rarity: 'UNIQUE',
      slotType: 'Charm 1',
      quality: 0,
      implicits: ['Used when you become Frozen'],
      explicits: [],
    },
    'charm-stone': {
      id: 'charm-stone',
      name: "Analyst's Stone Charm of the Verdant",
      baseName: 'Stone Charm',
      rarity: 'MAGIC',
      slotType: 'Charm 2',
      quality: 0,
      implicits: ['Used when you become Stunned'],
      explicits: [],
    },
    'flask-life': {
      id: 'flask-life',
      name: 'Impairing Ultimate Life Flask of the Verdant',
      baseName: 'Ultimate Life Flask',
      rarity: 'MAGIC',
      slotType: 'Flask 1',
      quality: 20,
      implicits: [],
      explicits: [],
    },
  };
  build.equipped = {
    'Body Armour': 'body-gale-skin',
    'Weapon 2': 'quiver-cadiro',
    'Charm 1': 'charm-nascent',
    'Charm 2': 'charm-stone',
    'Flask 1': 'flask-life',
  };
  return build;
}

describe('Festering Wounds breakdown source', () => {
  it.each([
    ['en', 'Festering Wounds (20)'],
    ['zh-CN', '溃烂伤口（20 层）'],
    ['zh-TW', '潰爛傷口（20 層）'],
  ] as const)('localizes the source in %s', (locale, expected) => {
    expect(localizeBreakdownSource('Festering Wounds (20)', locale, 'poe2')).toBe(expected);
    expect(localizeBreakdownSource('[FesteringWounds|Festering Wounds] (20)', locale, 'poe2')).toBe(expected);
  });
});

describe('Runic Ward breakdown sources', () => {
  it.each([
    ['en', 'Life Gained as Extra Runic Ward', 'Base', 'Mana Regeneration Applied to Runic Ward'],
    ['zh-CN', '生命获得额外最大符文结界', '基础值', '魔力回复同时回复符文结界'],
    ['zh-TW', '生命獲得額外最大符文結界', '基礎值', '魔力回復同時回復符文結界'],
  ] as const)('localizes the Ward and regeneration breakdown in %s', (locale, lifeSource, baseSource, manaStep) => {
    const build = createEmptyBuild('poe2');
    build.config.customMods = 'Gain 15% of maximum Life as Extra maximum Runic Ward\n' +
      'Mana Recovery from Regeneration is also applied to Runic Ward';
    const { breakdowns } = calculateBuild(build);
    const ward = breakdowns?.find(row => row.label === 'Maximum Runic Ward');
    const regen = breakdowns?.find(row => row.label === 'Runic Ward Regeneration');
    const localize = (row: NonNullable<typeof ward>) => row.sources.map(s => localizeBreakdownSource(s.source, locale, 'poe2'));
    const wardSources = localize(ward!);
    const regenSources = localize(regen!);
    expect(wardSources).toContain(lifeSource);
    expect(regenSources).toContain(baseSource);
    const mana = regen?.formulaSteps?.find(s => s.id === 'mana');
    expect(locale === 'en' ? mana?.label : locale === 'zh-CN' ? mana?.labelZh : mana?.labelZhTw).toBe(manaStep);
    if (locale !== 'en') for (const s of [...wardSources, ...regenSources]) expect(s).not.toMatch(/[A-Za-z]/);
  });
});

describe('Recoup duration display', () => {
  it.each([
    ['en', 'Life Recoup 30% over 3s', 'Mana Recoup 40% over 4s', 'ES Recoup 20% over 8s'],
    ['zh-CN', '生命吸纳 30% / 3秒', '魔力吸纳 40% / 4秒', '护盾吸纳 20% / 8秒'],
    ['zh-TW', '生命吸納 30% / 3秒', '魔力吸納 40% / 4秒', '護盾吸納 20% / 8秒'],
  ] as const)('shows each resource duration in %s', (locale, ...labels) => {
    const build = createEmptyBuild('poe2');
    build.config.customMods = [
      '30% of Damage taken Recouped as Life', 'Life Recoup Effects instead occur over 3 seconds',
      '40% of Damage taken Recouped as Mana', 'Mana Recoup Effects instead occur over 4 seconds',
      '20% of Damage taken Recouped as Energy Shield',
    ].join('\n');
    const { defence } = calculateBuild(build);
    const html = renderToStaticMarkup(createElement(DefenceMitigationPanel, { build, defence, locale, updateConfig: () => {} }));
    for (const label of labels) expect(html).toContain(label);
  });
});

describe('Waistgate flask eligibility', () => {
  it.each([
    ['en', 'Life and Mana Flasks can be equipped in either slot'],
    ['en', 'Life and Mana Flasks can be equipped in any [Flask|Flask] slot'],
    ['zh-CN', '生命和魔力药剂可装备于任意药剂栏位内'],
    ['zh-CN', '生命和魔力药剂可以装备在任一药剂栏位'],
    ['zh-TW', '生命和魔力藥劑可裝備於任意藥劑欄位內'],
    ['zh-TW', '生命與魔力藥劑可以裝備在任一藥劑欄位內'],
  ] as const)('allows either flask slot with the %s belt modifier %s', (locale, text) => {
    const build = createEmptyBuild('poe2');
    build.items = {
      belt: { id: 'belt', name: 'Waistgate', baseName: 'Heavy Belt', rarity: 'UNIQUE', slotType: 'Belt',
        quality: 0, implicits: [], explicits: [text] },
      life: { id: 'life', name: 'Ultimate Life Flask', baseName: 'Ultimate Life Flask', rarity: 'NORMAL',
        slotType: 'Flask 2', quality: 0, implicits: [], explicits: [] },
      mana: { id: 'mana', name: 'Ultimate Mana Flask', baseName: 'Ultimate Mana Flask', rarity: 'NORMAL',
        slotType: 'Flask 1', quality: 0, implicits: [], explicits: [] },
    };
    build.equipped = { Belt: 'belt', 'Flask 1': 'mana', 'Flask 2': 'life' };
    expect(hasPoe2LifeManaFlaskAnySlot(build)).toBe(true);
    expect(getDisabledPoe2Flasks(build, locale)).toEqual({});

    delete build.equipped.Belt;
    expect(hasPoe2LifeManaFlaskAnySlot(build)).toBe(false);
    expect(getDisabledPoe2Flasks(build, locale)).toEqual({ 'Flask 1': expect.any(String), 'Flask 2': expect.any(String) });
  });
});

describe('Staged Poison breakdown qualifiers', () => {
  beforeAll(() => {
    registerGemsData('poe2', JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-gems.json'), 'utf8')) as CompactGemsPayload);
  });

  it.each([
    ['en', 'Custom Modifiers [Poison Magnitude]', "Support: Tacati's Ire [Faster Poison]", 'Custom Modifiers [Enemy Taken]'],
    ['zh-CN', '自定义词缀 [中毒强度]', '辅助宝石: 塔卡提之怒 [中毒加速]', '自定义词缀 [敌方承伤]'],
    ['zh-TW', '自訂詞綴 [中毒強度]', '輔助寶石: 特卡蒂的憤怒 [中毒加速]', '自訂詞綴 [敵方承傷]'],
  ] as const)('localizes staged Poison sources in %s', (locale, magnitude, faster, taken) => {
    expect(localizeBreakdownSource('Custom Modifiers [Poison Magnitude]', locale, 'poe2')).toBe(magnitude);
    expect(localizeBreakdownSource("Support: Tacati's Ire [Faster Poison]", locale, 'poe2')).toBe(faster);
    expect(localizeBreakdownSource('Custom Modifiers [Enemy Taken]', locale, 'poe2')).toBe(taken);
  });
});

describe('breakdownSourceLabel Issue #40 localization', () => {
  beforeAll(() => {
    poe2TreeV1 = hydrateCompactTree(
      JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-tree-1_0.json'), 'utf8')) as CompactTreePayload,
    );
    registerTreeData(poe2TreeV1);
    registerBaseItems(
      JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-bases.json'), 'utf8')) as CompactBaseItemsPayload,
    );
    registerUniques(
      JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-uniques.json'), 'utf8')) as CompactUniquesPayload,
    );
    registerGemsData(
      'poe2',
      JSON.parse(fs.readFileSync(path.join(dataDir, 'poe2-gems.json'), 'utf8')) as CompactGemsPayload,
    );
  });

  it('indexes PoE 2 classOptions and variantEffects in buildPassiveNodeNameMap', () => {
    const nodeNameMap = buildPassiveNodeNameMap(poe2TreeV1);
    const context: BreakdownSourceContext = { tree: poe2TreeV1, nodeNameMap };

    // Class options: Nimble Hands & Shadewalk
    expect(localizeBreakdownSource('Tree: Nimble Hands', 'zh-CN', 'poe2', context)).toBe('天赋: 灵巧之手');
    expect(localizeBreakdownSource('Tree: Nimble Hands', 'zh-TW', 'poe2', context)).toBe('天賦: 靈巧雙手');
    expect(localizeBreakdownSource('Tree: Nimble Hands', 'en', 'poe2', context)).toBe('Tree: Nimble Hands');

    expect(localizeBreakdownSource('Tree: Shadewalk', 'zh-CN', 'poe2', context)).toBe('天赋: 暗影阔步');
    expect(localizeBreakdownSource('Tree: Shadewalk', 'zh-TW', 'poe2', context)).toBe('天賦: 影行');
    expect(localizeBreakdownSource('Tree: Shadewalk', 'en', 'poe2', context)).toBe('Tree: Shadewalk');

    // Target: Cadigan's Forge preserves colon and picks up variantEffects zhTw
    expect(localizePassiveNodeName("Target: Cadigan's Forge", 'zh-CN', context)).toBe('目标：卡迪甘的锻炉');
    expect(localizePassiveNodeName("Target: Cadigan's Forge", 'zh-TW', context)).toBe('目標：卡迪根的熔爐');
    expect(localizePassiveNodeName("Target: Cadigan's Forge", 'en', context)).toBe("Target: Cadigan's Forge");

    // Sniper & Stolen Sight
    expect(localizePassiveNodeName('Sniper', 'zh-CN', context)).toBe('狙击手');
    expect(localizePassiveNodeName('Sniper', 'zh-TW', context)).toBe('狙擊手');
    expect(localizePassiveNodeName('Sniper', 'en', context)).toBe('Sniper');

    expect(localizePassiveNodeName('Stolen Sight', 'zh-CN', context)).toBe('被窃之视');
    expect(localizePassiveNodeName('Stolen Sight', 'zh-TW', context)).toBe('被竊之視');
    expect(localizePassiveNodeName('Stolen Sight', 'en', context)).toBe('Stolen Sight');

    // Also works directly via context.tree without prebuilt nodeNameMap
    expect(localizePassiveNodeName('Nimble Hands', 'zh-CN', { tree: poe2TreeV1 })).toBe('灵巧之手');
    expect(localizePassiveNodeName('Shadewalk', 'zh-TW', { tree: poe2TreeV1 })).toBe('影行');
  });

  it('localizes PoE 2 tree stat lines via localizeTreeStatLine (including multiline and split lines)', () => {
    // Sniper — joined single line
    expect(
      localizeTreeStatLine(
        poe2TreeV1,
        'Sniper',
        'Arrows gain Critical Damage Bonus as they travel farther, up to 50% increased Critical Damage Bonus after 7 metres',
        'zh-CN',
      ),
    ).toBe('箭矢的暴击伤害加成随飞行距离提高，飞行 7 米后最多提高 50%');
    expect(
      localizeTreeStatLine(
        poe2TreeV1,
        'Sniper',
        'Arrows gain Critical Damage Bonus as they travel farther, up to 50% increased Critical Damage Bonus after 7 metres',
        'zh-TW',
      ),
    ).toBe('箭矢的暴擊加成隨飛行距離增加，飛行 7 米後最多增加 50%');
    expect(
      localizeTreeStatLine(
        poe2TreeV1,
        'Sniper',
        'Arrows gain Critical Damage Bonus as they travel farther, up to 50% increased Critical Damage Bonus after 7 metres',
        'en',
      ),
    ).toBeNull();

    // Sniper — split prefix fragment (when splitStatLines splits before digit)
    expect(
      localizeTreeStatLine(
        poe2TreeV1,
        'Sniper',
        'Arrows gain Critical Damage Bonus as they travel farther, up to',
        'zh-CN',
      ),
    ).toBe('箭矢的暴击伤害加成随飞行距离提高，飞行 7 米后最多提高 50%');

    // Stolen Sight
    expect(
      localizeTreeStatLine(
        poe2TreeV1,
        'Stolen Sight',
        'You have Stolen Sight while a Blinded enemy is in your Presence',
        'zh-CN',
        'Shadow',
        'Infiltrator',
      ),
    ).toBe('周围有致盲敌人时，你获得窃取视野');
    expect(
      localizeTreeStatLine(
        poe2TreeV1,
        'Stolen Sight',
        'You have Stolen Sight while a Blinded enemy is in your Presence',
        'zh-TW',
        'Shadow',
        'Infiltrator',
      ),
    ).toBe('周圍有致盲敵人時，你獲得竊取視野');

    // Target: Cadigan's Forge — base line and variantEffect line
    expect(
      localizeTreeStatLine(
        poe2TreeV1,
        "Target: Cadigan's Forge",
        'You infiltrated the forges of Kalguur, and returned with the secrets of Runeforging:',
        'zh-CN',
        'Shadow',
        'Infiltrator',
      ),
    ).toBe('你潜入了卡古兰人的锻造厂，带着符文锻造的秘密归来：');
    expect(
      localizeTreeStatLine(
        poe2TreeV1,
        "Target: Cadigan's Forge",
        '+1 to maximum Runic Ward per 5 Armour and Evasion on Equipped Body Armour',
        'zh-CN',
        'Shadow',
        'Infiltrator',
      ),
    ).toBe('已装备的胸甲每有 5 点护甲和闪避，符文结界上限 +1');
    expect(
      localizeTreeStatLine(
        poe2TreeV1,
        "Target: Cadigan's Forge",
        '+1 to maximum Runic Ward per 5 Armour and Evasion on Equipped Body Armour',
        'zh-TW',
        'Shadow',
        'Infiltrator',
      ),
    ).toBe('已裝備胸甲每有 5 點護甲與閃避值，符文守護上限 +1');

    // classOptions stat line (Shadewalk)
    expect(
      localizeTreeStatLine(
        poe2TreeV1,
        'Shadewalk',
        '4% increased Movement Speed',
        'zh-TW',
        'Shadow',
        'Infiltrator',
      ),
    ).toBe('增加4%移動速度');

    // Strips PoE 2 [Key|Display] inline markup cleanly
    const syntheticTree: PassiveTreeData = {
      game: 'poe2',
      version: '1_0',
      classStartNodeIds: {},
      nodes: {
        1: {
          id: 1,
          name: { en: 'Markup Test', zh: '标记测试' },
          kind: 'notable',
          x: 0,
          y: 0,
          adjacent: [],
          stats: ['Gain [Stealth|Stealth] on [Kill|Kill]'],
          statsZh: ['[Kill|击败]时获得[Stealth|潜行]'],
          statsZhTw: ['[Kill|擊殺]時獲得[Stealth|潛行]'],
        },
      },
    };
    expect(localizeTreeStatLine(syntheticTree, 'Markup Test', 'Gain Stealth on Kill', 'zh-CN')).toBe('击败时获得潜行');
    expect(localizeTreeStatLine(syntheticTree, 'Markup Test', 'Gain Stealth on Kill', 'zh-TW')).toBe('擊殺時獲得潛行');
  });

  it('localizes PoE 2 unique and magic charm/flask names across en, zh-CN, and zh-TW', () => {
    const build = buildIssue40Poe2Build();
    const context: BreakdownSourceContext = { build, tree: poe2TreeV1 };

    // Uniques: Cadiro's Gambit & Nascent Hope
    expect(localizeItemNameIfKnown("Cadiro's Gambit", 'zh-CN', 'poe2', 'Weapon 2', context)).toBe('卡迪罗的赌局');
    expect(localizeItemNameIfKnown("Cadiro's Gambit", 'zh-TW', 'poe2', 'Weapon 2', context)).toBe('卡迪羅的詭計');
    expect(localizeItemNameIfKnown("Cadiro's Gambit", 'en', 'poe2', 'Weapon 2', context)).toBe("Cadiro's Gambit");

    expect(localizeItemNameIfKnown('Nascent Hope', 'zh-CN', 'poe2', 'Charm 1', context)).toBe('新生希望');
    expect(localizeItemNameIfKnown('Nascent Hope', 'zh-TW', 'poe2', 'Charm 1', context)).toBe('萌芽希望');
    expect(localizeItemNameIfKnown('Nascent Hope', 'en', 'poe2', 'Charm 1', context)).toBe('Nascent Hope');

    // Magic charm & flask names with English affixes (both with and without build context)
    expect(
      localizeItemNameIfKnown("Analyst's Stone Charm of the Verdant", 'zh-CN', 'poe2'),
    ).toBe('磐石咒符');
    expect(
      localizeItemNameIfKnown("Analyst's Stone Charm of the Verdant", 'zh-TW', 'poe2'),
    ).toBe('岩石護符');
    expect(
      localizeItemNameIfKnown("Analyst's Stone Charm of the Verdant", 'en', 'poe2'),
    ).toBe("Analyst's Stone Charm of the Verdant");

    expect(
      localizeItemNameIfKnown('Impairing Ultimate Life Flask of the Verdant', 'zh-CN', 'poe2'),
    ).toBe('终极生命药剂');
    expect(
      localizeItemNameIfKnown('Impairing Ultimate Life Flask of the Verdant', 'zh-TW', 'poe2'),
    ).toBe('終極生命藥劑');
    expect(
      localizeItemNameIfKnown('Impairing Ultimate Life Flask of the Verdant', 'en', 'poe2'),
    ).toBe('Impairing Ultimate Life Flask of the Verdant');

    expect(
      localizeBreakdownSource('Flask (Flask 1): Impairing Ultimate Life Flask of the Verdant', 'zh-CN', 'poe2', context),
    ).toContain('终极生命药剂');
  });

  it('localizes socketed rare jewels via build.tree.socketedJewels and resolveLocalizedItemDisplay', () => {
    const build = buildIssue40Poe2Build();
    const context: BreakdownSourceContext = { build, tree: poe2TreeV1 };

    expect(localizeBreakdownSource('Jewel (10001): Chimeric Vessel', 'zh-CN', 'poe2', context)).toBe('珠宝: 蓝玉');
    expect(localizeBreakdownSource('Jewel (10001): Chimeric Vessel', 'zh-TW', 'poe2', context)).toBe('珠寶: 藍玉');
    expect(localizeBreakdownSource('Jewel (10001): Chimeric Vessel', 'en', 'poe2', context)).toBe('Jewel (10001): Chimeric Vessel');

    expect(localizeBreakdownSource('Jewel (10002): Plague Splinter', 'zh-CN', 'poe2', context)).toBe('珠宝: 翡翠');
    expect(localizeBreakdownSource('Jewel (10002): Plague Splinter', 'zh-TW', 'poe2', context)).toBe('珠寶: 翠綠');
    expect(localizeBreakdownSource('Jewel (10002): Plague Splinter', 'en', 'poe2', context)).toBe('Jewel (10002): Plague Splinter');

    expect(localizeBreakdownSource('Jewel (10003): Chimeric Stone', 'zh-CN', 'poe2', context)).toBe('珠宝: 红玉');
    expect(localizeBreakdownSource('Jewel (10003): Chimeric Stone', 'zh-TW', 'poe2', context)).toBe('珠寶: 紅玉');
    expect(localizeBreakdownSource('Jewel (10003): Chimeric Stone', 'en', 'poe2', context)).toBe('Jewel (10003): Chimeric Stone');
  });

  it('localizes Support Buff, PoE2 Curse Scaling, Movement Penalty, and Escape Artist provenance', () => {
    const build = buildIssue40Poe2Build();
    const context: BreakdownSourceContext = { build, tree: poe2TreeV1 };

    // Support Buff: Precision II
    expect(classifyBreakdownSourceCategory('Support Buff: Precision II')).toBe('skills');
    expect(localizeBreakdownSource('Support Buff: Precision II', 'zh-CN', 'poe2', context)).toBe('辅助增益: 精准 II');
    expect(localizeBreakdownSource('Support Buff: Precision II', 'zh-TW', 'poe2', context)).toBe('輔助增益: 精準 II');
    expect(localizeBreakdownSource('Support Buff: Precision II', 'en', 'poe2', context)).toBe('Support Buff: Precision II');

    // PoE2 Curse Scaling (Elemental Weakness)
    expect(classifyBreakdownSourceCategory('PoE2 Curse Scaling (Elemental Weakness)')).toBe('auras');
    expect(localizeBreakdownSource('PoE2 Curse Scaling (Elemental Weakness)', 'zh-CN', 'poe2', context)).toBe(
      '诅咒倍率（元素要害）',
    );
    expect(localizeBreakdownSource('PoE2 Curse Scaling (Elemental Weakness)', 'zh-TW', 'poe2', context)).toBe(
      '詛咒倍率（元素要害）',
    );
    expect(localizeBreakdownSource('PoE2 Curse Scaling (Elemental Weakness)', 'en', 'poe2', context)).toBe(
      'PoE2 Curse Scaling (Elemental Weakness)',
    );

    // Item (Body Armour): Gale Skin (Movement Penalty)
    expect(
      localizeBreakdownSource('Item (Body Armour): Gale Skin (Movement Penalty)', 'zh-CN', 'poe2', context),
    ).toBe('装备 (胸甲): 滑击背心（移速惩罚）');
    expect(
      localizeBreakdownSource('Item (Body Armour): Gale Skin (Movement Penalty)', 'zh-TW', 'poe2', context),
    ).toBe('裝備 (胸甲): 快速打擊背心（移速懲罰）');
    expect(
      localizeBreakdownSource('Item (Body Armour): Gale Skin (Movement Penalty)', 'en', 'poe2', context),
    ).toBe('Item (Body Armour): Gale Skin (Movement Penalty)');

    // Escape Artist (Body Armour Evasion)
    expect(localizeBreakdownSource('Escape Artist (Body Armour Evasion)', 'zh-CN', 'poe1')).toBe(
      '逃脱大师 (胸甲闪避值)',
    );
    expect(localizeBreakdownSource('Escape Artist (Body Armour Evasion)', 'zh-TW', 'poe1')).toBe(
      '逃脫大師 (胸甲閃避值)',
    );
    expect(localizeBreakdownSource('Escape Artist (Body Armour Evasion)', 'en', 'poe1')).toBe(
      'Escape Artist (Body Armour Evasion)',
    );

    // Fully Broken Armour & formatted breakdown values (% ES, % faster start, max 100%)
    expect(localizeBreakdownSource('Fully Broken Armour', 'zh-CN', 'poe2')).toBe('完全破甲');
    expect(localizeBreakdownSource('Fully Broken Armour', 'zh-TW', 'poe2')).toBe('完全破甲');
    expect(localizeBreakdownSource('Fully Broken Armour', 'en', 'poe2')).toBe('Fully Broken Armour');

    expect(localizeBreakdownValue('12.5 (1.5% ES)', 'zh-CN')).toBe('12.5 (1.5% 能量护盾)');
    expect(localizeBreakdownValue('12.5 (1.5% ES)', 'zh-TW')).toBe('12.5 (1.5% 能量護盾)');
    expect(localizeBreakdownValue('12.5 (1.5% ES)', 'en')).toBe('12.5 (1.5% ES)');

    expect(localizeBreakdownValue('+20% faster start', 'zh-CN')).toBe('+20% 加速开始充能');
    expect(localizeBreakdownValue('+20% faster start', 'zh-TW')).toBe('+20% 加速開始充能');
    expect(localizeBreakdownValue('+20% faster start', 'en')).toBe('+20% faster start');

    expect(localizeBreakdownValue('100 (max 100%)', 'zh-CN')).toBe('100（上限 100%）');
    expect(localizeBreakdownValue('100 (max 100%)', 'zh-TW')).toBe('100（上限 100%）');
    expect(localizeBreakdownValue('100 (max 100%)', 'en')).toBe('100 (max 100%)');
  });
});

describe('Zero-Energy trigger breakdown sources', () => {
  it.each([
    ['No Triggering Skill Found', '未找到触发技能', '未找到觸發技能'],
    ['Insufficient Maximum Energy', '最大能量不足', '最大能量不足'],
    ['No Socketed Energy Payload', '插槽内没有消耗能量的技能', '插槽內沒有消耗能量的技能'],
    ['Zero Energy Generated', '未获得能量', '未獲得能量'],
  ])('localizes %s in each supported locale', (source, cn, tw) => {
    expect(localizeBreakdownSource(source, 'en', 'poe2')).toBe(source);
    expect(localizeBreakdownSource(source, 'zh-CN', 'poe2')).toBe(cn);
    expect(localizeBreakdownSource(source, 'zh-TW', 'poe2')).toBe(tw);
  });
});

describe('Mana before Life breakdown values', () => {
  it.each([
    ['Cold 20% / Fire 30% · 1,200 (+ ES)', '冰霜 20% / 火焰 30% · 1,200 (+ 能量护盾)', '冰冷 20% / 火焰 30% · 1,200 (+ 能量護盾)'],
    ['All 10% / Ele 25% · 850', '全部 10% / 元素 25% · 850', '全部 10% / 元素 25% · 850'],
    ['Phys 5% / Light 12.5% / Chaos 20%', '物理 5% / 闪电 12.5% / 混沌 20%', '物理 5% / 閃電 12.5% / 混沌 20%'],
  ])('localizes damage scopes in %s', (value, cn, tw) => {
    expect(localizeBreakdownValue(value, 'en')).toBe(value);
    expect(localizeBreakdownValue(value, 'zh-CN')).toBe(cn);
    expect(localizeBreakdownValue(value, 'zh-TW')).toBe(tw);
  });

  it('only translates standalone damage scopes followed by percentages', () => {
    expect(localizeBreakdownValue('Fire 100 / WildFire 20% / Light Radius', 'zh-CN')).toBe(
      'Fire 100 / WildFire 20% / Light Radius',
    );
  });
});

describe('Composite modifier sources', () => {
  beforeAll(() => {
    registerUniques(JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-uniques.json'), 'utf8')));
    registerGemsData('poe1', JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-gems.json'), 'utf8')));
  });

  it.each([
    ['poe1', 'Pantheon: Soul of Lunaris', '万神殿: 月影女神之魂', '萬神殿: 月影女神之魂'],
    ['poe1', 'Repeat Per Repeat Damage (Average)', '重复施法逐次增伤 (平均)', '重複施法逐次增傷 (平均)'],
    ['poe1', 'Scorched Ground (Enemy Res)', '焦灼地面（敌人抗性）', '焦灼地面（敵人抗性）'],
    ['poe2', 'Tree: Heavy Armour (Strength Requirements)', '天赋: 重甲（力量需求）', '天賦: 重甲（力量需求）'],
    ['poe2', 'Unholy Might [Extra Chaos]', '邪恶之力 [额外混沌]', '邪惡之力 [額外混沌]'],
    ['poe2', 'Skill: Virtuous Barrier (Essence of Virtue)', '主动技能: 美德壁垒（美德精华）', '主動技能: 高尚禦盾（美德精髓）'],
    ['poe1', 'Cluster Small (6910): Rapture Star', '星团小点: Rapture Star', '星團小點: Rapture Star'],
  ] as const)('renders %s source %s with its qualifier', (game, source, cn, tw) => {
    expect(localizeBreakdownSource(source, 'zh-CN', game)).toBe(cn);
    expect(localizeBreakdownSource(source, 'zh-TW', game)).toBe(tw);
    expect(localizeBreakdownSource(source, 'en', game)).toBe(source);
  });

  it.each(['zh-CN', 'zh-TW'] as const)('localizes remaining gods and fixed fixture names in %s', locale => {
    const gods = ['the Brine King', 'Solaris', 'Arakaali', 'Abberath', 'Gruthkul', 'Yugul', 'Shakari', 'Tukohama', 'Ralakesh', 'Garukhan', 'Ryslatha'];
    for (const source of [
      ...gods.map(god => 'Pantheon: Soul of ' + god),
      'Tree: Tattoo of the Ramako Archer', 'Tree: Tattoo of the Hinekora Warrior', 'Tree: Runegraft of the Fortress',
      'Anoint: Force of Darkness', 'Timeless Jewel (Lethal Pride 15537, Kaom)', 'Timeless Jewel (Lethal Pride 15676, Akoya)',
      'Split Personality (46393, dist=51)', 'Item (Weapon 1): Foulborn Tulfall', 'Jewel (44169): Bound By Destiny',
      "Item (Leg): Greater Skeletal Warrior's Leg [Implicit] [Cold]",
    ]) {
      expect(localizeBreakdownSource(source, locale, 'poe1'), source).not.toMatch(/[a-z]/i);
    }
  });

  it.each(['zh-CN', 'zh-TW'] as const)('localizes mechanics and preserves generated names in %s', locale => {
    for (const source of ['The Light of Meaning (48768): The Light of Meaning', 'Might of the Meek (6230): Might of the Meek',
      'Spell Damage Applies to Attacks', 'Uptime Scaled Pact of Lycia', 'Dual Wielding (Doubled)']) {
      expect(localizeBreakdownSource(source, locale, 'poe1')).not.toMatch(/[A-Za-z]{3}/);
    }
    for (const source of ['Uptime Scaled Empowered Attacks', 'Uptime Scaled Boosted Skills',
      'Projectile Speed Applies to Projectile Damage', 'Bear Form', 'Wolf Form', 'Wyvern Form',
      "Predator's Mark (Pounce Q0)", 'Item (Boots): FourUniqueBootsInt3 [Implicit] (Exposure)',
      'Item (Boots): FourUniqueBootsInt3 (Stepped Adjustment)']) {
      expect(localizeBreakdownSource(source, locale, 'poe2')).not.toMatch(/[A-Za-z]{3}/);
    }
    expect(localizeBreakdownSource('Cluster Small (123): Rapture Star', locale, 'poe1')).toContain('Rapture Star');
  });

  it('uses the localized base for an ambiguous planner item and hides the ID in English too', () => {
    const build = buildIssue40Poe2Build();
    const name = 'FourUniqueBelt21';
    build.items.belt = { ...build.items['jewel-ruby']!, name, baseName: 'Fine Belt', baseNameZh: '精致腰带' };
    expect(localizeItemNameIfKnown(name, 'zh-CN', 'poe2', 'Belt', { build })).toContain('精致腰带');
    expect(localizeBreakdownSource('Item (Belt): FourUniqueBelt21', 'en', 'poe2', { build })).not.toContain(name);
  });
});

describe('Bilingual calculator provenance', () => {
  it.each([
    ['Config', '配置', '配置'],
    ['Unique Boss', '传奇首领', '傳奇頭目'],
    ['PoE2 default', 'PoE 2 默认值', 'PoE 2 預設值'],
    ['conquered', '永恒征服', '永恆征服'],
    ['desecrated_override', '深渊亵渎词缀', '深淵褻瀆詞綴'],
    ['Debuff: Bear Trap', '减益: 捕熊陷阱', '減益: 捕熊陷阱'],
    ['Blood and Sand (Blood Stance)', '血与沙 (鲜血姿态)', '血腥沙戮 (鮮血姿態)'],
    ['Trinity (Full Resonance)', '三位一体（辅） (满共鸣)', '三體輔助 (滿共鳴)'],
    ['Summon Skitterbots (Bonechill)', '召唤飞掠者 (彻骨)', '召喚探測機獸 (刺骨)'],
    ['Arc alternate quality', '电弧的替代品质效果', '電弧的替代品質效果'],
    ['Arc DoT Multiplier', '电弧的持续伤害倍率', '電弧的持續傷害倍率'],
    ['Arc (4 Remaining Chains)', '电弧 (4 次剩余连锁)', '電弧 (4 次剩餘連鎖)'],
    ['PoE2 Curse Scaling (Temporal Chains)', '诅咒倍率（时空锁链）', '詛咒倍率（時空鎖鏈）'],
    ['Skill: Arc (Precision Aura Effect)', '主动技能: 电弧 (精准的光环效果)', '主動技能: 電弧 (精準的光環效果)'],
    ['Rage (19)', '盛怒 (19)', '盛怒 (19)'],
  ])('localizes the source and its qualifier for %s', (source, cn, tw) => {
    expect(localizeBreakdownSource(source, 'zh-CN')).toBe(cn);
    expect(localizeBreakdownSource(source, 'zh-TW')).toBe(tw);
    expect(localizeBreakdownSource(source, 'en')).toBe(source);
  });

  it('composes translated qualifications in their original order', () => {
    const source = 'Skill: Arc (Spiritual Aid) (Enemy Res) [LUT]';
    expect(localizeBreakdownSource(source, 'zh-CN')).toBe('主动技能: 电弧 (灵魂援助)（敌人抗性） [永恒星盘]');
    expect(localizeBreakdownSource(source, 'zh-TW')).toBe('主動技能: 電弧 (靈魂援助)（敵人抗性） [永恆星盤]');
    expect(localizeBreakdownSource(source, 'en')).toBe(source);
  });
});

describe('endgame breakdown sources across all loadouts', () => {
  beforeAll(registerOracleData);
  beforeAll(registerLocalizedItems);

  it.each(locales)('renders native skill, item, aura and passive sources in %s', async lang => {
    const sources = new Set<string>();
    function visit(value: unknown) {
      if (!value || typeof value !== 'object') return;
      for (const [key, child] of Object.entries(value)) {
        if (key === 'source' && typeof child === 'string') sources.add(child);
        else visit(child);
      }
    }
    const covered = new Map<string, string[]>();
    let idx = 0;
    for (const entry of localizedCases) {
      if (++idx % 4 === 0) await setImmediate();
      const id = entry.sample.caseId;
      if (!covered.has(id)) covered.set(id, []);
      covered.get(id)!.push(entry.id);
      const build = pasteBuild(entry, lang);
      const tree = getTreeForGame(build.game, build.tree.treeVersion);
      const context = { build, tree, nodeNameMap: buildPassiveNodeNameMap(tree) };
      sources.clear();
      visit(calculateBuild(build));
      expect(sources.size).toBeGreaterThan(5);
      for (const source of sources) {
        const label = localizeBreakdownSource(source, lang, build.game, context);
        expect(label, source).not.toMatch(/\[[^\]]+\||\{\d+\}|imp_item_|poe[12]_/);
        // Localized support names retain their official Roman tier suffix.
        if (lang !== 'en') expect(label.replace(/(?<=\p{Script=Han}) (?:II|III)$/u, ''), source).not.toMatch(/[A-Za-z]/);
      }
    }
    const cases = shards.flatMap(shard => shard.cases);
    expect(covered.size).toBe(25);
    for (const sample of cases) {
      expect(covered.get(sample.caseId)).toEqual(sample.steps.map(step => step.oracleId));
    }
    const quality = localizeBreakdownSource('Support: Predator (Q30)', lang, 'poe1');
    expect(quality).toContain(lang === 'en' ? 'Predator (Q30)' :
      lang === 'zh-CN' ? '掠食（辅） (品质 30%)' : '掠奪者輔助 (品質 30%)');
    expect(localizeBreakdownSource('Lunaris Boost', lang, 'poe2')).toBe(
      lang === 'en' ? 'Lunaris Boost' : lang === 'zh-CN' ? '月神加持' : '月神強化',
    );
  }, 120_000);
});

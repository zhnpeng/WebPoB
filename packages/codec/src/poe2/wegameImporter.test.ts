import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput } from '@webpob/core';
import { isSlotActiveForWeaponSet } from '@webpob/core';
import { getBaseItemStats, getClassesForGame, getGemById, hydrateCompactTree, registerBaseItems, registerClassesData, registerGemsData, registerTreeData, setLatestTreeVersion } from '@webpob/data';
import { normalizeStatLineToEn, toTraditionalZh } from '@webpob/i18n';
import {
  cleanWeGameMarkup,
  extractWeGamePoe2ShareCode,
  fetchWeGamePoe2Build,
  fetchWeGamePoe2BuildWithDiagnostics,
  isRetryableWeGameRpcError,
  isWeGamePoe2ShareUrl,
  parseWeGamePoe2Build,
  parseWeGamePoe2BuildWithDiagnostics,
  type WeGamePoe2Bundle,
  type WeGameProperty,
  type WeGameSkillOverride,
} from './wegameImporter.js';
import { buildToPobXml, RemoteBuildFetchError, xmlToBuild } from '../pobCode.js';
import { parseCharacterJsonToBuild } from '../characterImporter.js';
import { formatItemToPobText, parseItemText } from '../itemParser.js';

beforeAll(() => {
  const treePath = path.resolve(process.cwd(), 'apps/web/public/data/poe2-tree-0_5.json');
  if (fs.existsSync(treePath)) {
    const raw = JSON.parse(fs.readFileSync(treePath, 'utf8'));
    registerTreeData(hydrateCompactTree(raw));
    setLatestTreeVersion('poe2', '0_5');
  }
  const gemsPath = path.resolve(process.cwd(), 'apps/web/public/data/poe2-gems.json');
  if (fs.existsSync(gemsPath)) {
    registerGemsData('poe2', JSON.parse(fs.readFileSync(gemsPath, 'utf8')));
  }
});

describe('WeGame 1.0 campaign rewards', () => {
  beforeAll(() => {
    registerTreeData(hydrateCompactTree(JSON.parse(fs.readFileSync(
      new URL('../../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url), 'utf8',
    ))));
    setLatestTreeVersion('poe2', '1_0');
    return () => setLatestTreeVersion('poe2', '0_5');
  });

  const rewards: [number, string, WeGameSkillOverride][] = [
    [22820, '59392', { name: '卡巴拉部族遗物', stats: ['[Charm|咒符]栏 +1', '咒符充能获取量提高 30%'] }],
    [22820, '53229', { id: 'QuestFlagRewardPassiveMedallionHyenaActive', name: '烈日部族遗物',
      stats: ['[Charm|咒符]效果的持续时间延长 30%', '[Charm|咒符]栏 +1'] }],
    [52660, '51539', { id: 'QuestFlagRewardPassiveSnakeLadyPotionUsed1', name: '岩石之蛇毒饮剂',
      stats: ['[StunThreshold|晕眩阈值]提高 25%'] }],
    [52660, '1322', { id: 'QuestFlagRewardPassiveSnakeLadyPotionUsed2', stats: ['[ElementalAilment|元素异常状态]阈值提高 30%'] }],
    [52660, '23584', { stats: ['[Mana|魔力]回复速度加快 25%'] }],
    [7855, '28411', { id: 'QuestFlagRewardPassiveTattoo3Used', name: '努葛玛呼的力量文身',
      grantedStrength: 5, stats: ['+5 [Strength|力量]'] }],
    [7855, '47471', { stats: ['+5% [Resistances|火焰抗性]'] }],
    [61559, '29191', { id: 'QuestFlagRewardPassiveTattoo2Used', name: '塔萨里奥的智慧文身',
      grantedIntelligence: 5, stats: ['+5 [Intelligence|智慧]'] }],
    [61559, '37405', { stats: ['[Resistances|冰冷抗性] +5%'] }],
    [30762, '27836', { id: 'QuestFlagRewardPassiveTattoo1Used', name: '塔赫亚的敏捷文身',
      grantedDexterity: 5, stats: ['+5 [Dexterity|敏捷]'] }],
    [30762, '24890', { stats: ['+5% 闪电抗性'] }],
    [61963, '53541', { id: 'QuestFlagRewardPassiveAct4KaomTotemUsed', name: '岗姆的训诫',
      stats: ['[Armour|护甲]，[Evasion|闪避]与[EnergyShield|能量护盾]提高 30%'] }],
    [61963, '28333', { name: '拉奇亚塔的训诫', stats: [
      '额外 +15% 的[Armour|护甲]同样作用于元素伤害', '获得相当于[Evade|闪避] 12% 的偏转值', '[EnergyShield|能量护盾]充能提前 12% 开始',
    ] }],
    [64768, '37114', { id: 'QuestFlagRewardPassiveJusticeScaleActive1_', name: '正义女神', stats: ['[Flask|药剂]的生命回复提高 30%'] }],
    [64768, '57480', { name: '正义女神', stats: ['[Flask|药剂]的魔力回复提高 30%'] }],
  ];

  it.each(rewards)('selects %i / %s from Tencent overrides and from stats alone', (node, effect, override) => {
    for (const choice of [override, { id: 'UnknownFlag', stats: override.stats }]) {
      const { tree, config } = parseWeGamePoe2Build({ talentTree: { talent_tree: {
        hashes: [node], skill_overrides: { [node]: choice }, quest_stats: override.stats,
      } } });
      expect(tree.masteryEffects[node]).toBe(effect);
      expect(tree.nodeOverrides?.[node]).toBeUndefined();
      expect(tree.attributeOverrides?.[node]).toBeUndefined();
      expect(config.customMods ?? '').toBe('');
    }
  });

  it('matches attribute tattoos with only granted values', () => {
    const { tree } = parseWeGamePoe2Build({ talentTree: { talent_tree: {
      hashes: [7855, 61559, 30762], skill_overrides: {
        7855: { grantedStrength: 5 }, 61559: { grantedIntelligence: 5, stats: [] }, 30762: { grantedDexterity: 5 },
      },
    } } });
    expect(tree.masteryEffects).toEqual({ 7855: '28411', 61559: '29191', 30762: '27836' });
    expect(tree.attributeOverrides).toBeUndefined();
    expect(tree.nodeOverrides).toBeUndefined();
  });

  it.each([
    ['60 [BrokenFace|Broken Boss Faces]', 60], ['59 个[BrokenFace|毁面首领]', 59],
    ['58 毀面首領', 58], ['57 毁面首领', 57], ['0 Broken Boss Faces', 0],
  ] as const)('stores %s in config and keeps only unrelated mods', (line, count) => {
    const { config } = parseWeGamePoe2Build({ talentTree: { talent_tree: {
      quest_stats: [line, '+1 Charm Slot', '+1 護符欄', '+5 to Strength'],
    } } });
    expect(config.configBossFaceBroken).toBe(count);
    expect(config.customMods).toBe('+5 to Strength');
  });

  it('prefers explicit quest stats over contradictory names, isolates unmatched quest overrides, and splits multiline quest_stats', () => {
    const contradictory = parseWeGamePoe2Build({
      talentTree: {
        talent_tree: {
          hashes: [7855],
          skill_overrides: {
            '7855': { name: '努葛玛呼的力量文身', stats: ['+5% to Fire Resistance'] },
          },
          quest_stats: ['+5% to Fire Resistance'],
        },
      },
    });
    expect(contradictory.tree.masteryEffects[7855]).toBe('47471');
    expect(contradictory.config.customMods ?? '').toBe('');

    const unmatchedAttr = parseWeGamePoe2Build({
      talentTree: {
        talent_tree: {
          hashes: [7855],
          skill_overrides: {
            '7855': { grantedStrength: 5, stats: ['+5% to Cold Resistance'] },
          },
        },
      },
    });
    expect(unmatchedAttr.tree.masteryEffects[7855]).toBeUndefined();
    expect(unmatchedAttr.tree.attributeOverrides).toBeUndefined();
    expect(unmatchedAttr.tree.nodeOverrides).toBeUndefined();
    expect(buildToPobXml(unmatchedAttr)).not.toContain('nodeId="7855"');

    const unmatchedUnknown = parseWeGamePoe2Build({
      talentTree: {
        talent_tree: {
          hashes: [7855],
          skill_overrides: {
            '7855': { stats: ['未知'] },
          },
        },
      },
    });
    expect(unmatchedUnknown.tree.masteryEffects[7855]).toBeUndefined();
    expect(unmatchedUnknown.tree.attributeOverrides).toBeUndefined();
    expect(unmatchedUnknown.tree.nodeOverrides).toBeUndefined();
    expect(buildToPobXml(unmatchedUnknown)).not.toContain('nodeId="7855"');

    const multiline = parseWeGamePoe2Build({
      talentTree: {
        talent_tree: {
          quest_stats: ['60 Broken Boss Faces\n+5 to Strength', null as unknown as string],
        },
      },
    });
    expect(multiline.config.configBossFaceBroken).toBe(60);
    expect(multiline.config.customMods).toBe('+5 to Strength');

    // Explicit name beats synthesized grantedStrength fallback when stats are absent, and [null] stats never throw.
    const namedWithGrantedAttr = parseWeGamePoe2Build({
      talentTree: {
        talent_tree: {
          hashes: [7855],
          skill_overrides: {
            '7855': { name: 'Fire Tattoo of Ngamahu', grantedStrength: 5 },
          },
          quest_stats: ['+5% to Fire Resistance'],
        },
      },
    });
    expect(namedWithGrantedAttr.tree.masteryEffects[7855]).toBe('47471');
    expect(namedWithGrantedAttr.config.customMods ?? '').toBe('');

    const nullOverrideStat = parseWeGamePoe2Build({
      talentTree: {
        talent_tree: {
          hashes: [7855],
          skill_overrides: {
            '7855': { stats: [null as unknown as string] },
          },
        },
      },
    });
    expect(nullOverrideStat.tree.masteryEffects[7855]).toBeUndefined();
    expect(nullOverrideStat.tree.attributeOverrides).toBeUndefined();
    expect(nullOverrideStat.tree.nodeOverrides).toBeUndefined();
  });
});

describe('WeGame skipped-gem diagnostics', () => {
  it('returns skipped-gem diagnostics through the share fetch API', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = decodeURIComponent(String(input));
      return new Response(JSON.stringify({ result: { error_code: 0 },
        ...(url.includes('/GetRoleInfo') ? { role: { role_id: '42' } } : {}),
        ...(url.includes('/GetSkills') ? { skills: [
          { baseType: 'Unknown Skill', socketedItems: [{ baseType: 'Unknown Orphan Support' }] },
          { baseType: 'Spark' },
        ] } : {}),
      }), { status: 200 });
    };
    const { build, skippedGems } = await fetchWeGamePoe2BuildWithDiagnostics(
      'SyntheticShareCode1234567890', undefined, { fetchImpl },
    );
    expect(build.skills[0]?.gems[0]?.gemId).toBe('poe2_spark');
    expect(skippedGems).toEqual([{ name: 'Unknown Skill', kind: 'active', skippedSupportCount: 1 }]);
  });

  it('reports unknown skills and linked supports without reporting deduplicated bare skills', () => {
    const { build, skippedGems } = parseWeGamePoe2BuildWithDiagnostics({ skills: { skills: [
      { baseType: 'Unknown Skill', socketedItems: [
        { baseType: 'Unknown Orphan Support', support: true },
        { baseType: 'Considered Casting', support: true },
      ] },
      { baseType: 'Spark', socketedItems: [
        { baseType: 'Unknown Support', support: true },
        { baseType: 'Considered Casting', support: true },
      ] },
      { baseType: 'Spark' },
      { baseType: 'Spark' },
    ] } });
    expect(skippedGems).toEqual([
      { name: 'Unknown Skill', kind: 'active', skippedSupportCount: 2 },
      { name: 'Unknown Support', kind: 'support', parentSkillName: 'Spark' },
    ]);
    expect(build.skills).toHaveLength(2);
    expect(build.skills[0]?.gems.map((gem) => gem.gemId)).toEqual(['poe2_spark', 'poe2_sup_considered_casting']);
    expect(build.skills[1]?.gems.map((gem) => gem.gemId)).toEqual(['poe2_spark']);
    expect(build.notes).toContain('Skipped unrecognized gems (2): Unknown Skill (and 2 socketed supports); Unknown Support.');
    expect(build.notes).not.toContain('Unknown Orphan Support');
  });

  it('keeps recognized imports clean and silently deduplicates bare granted skills', () => {
    const { build, skippedGems } = parseWeGamePoe2BuildWithDiagnostics({ skills: { skills: [
      { baseType: 'Spark' }, { baseType: 'Spark' },
    ] } });
    expect(skippedGems).toEqual([]);
    expect(build.skills).toHaveLength(1);
    expect(build.notes).not.toContain('Skipped');
  });

  it.each([0, 1])('reports an unknown active skill with %i socketed supports', (count) => {
    const { skippedGems } = parseWeGamePoe2BuildWithDiagnostics({ skills: { skills: [
      { baseType: 'Unknown Skill', socketedItems:
        Array.from({ length: count }, () => ({ baseType: 'Unknown Support', support: true })) },
    ] } });
    expect(skippedGems).toEqual([{ name: 'Unknown Skill', kind: 'active', skippedSupportCount: count }]);
  });
});

describe('1.0 authoritative weapon base types', () => {
  const catalog = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'apps/web/public/data/poe2-bases.json'), 'utf8')).bases;
  const tw = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'apps/web/public/data/poe2-i18n-zh-TW.json'), 'utf8')).bases;
  beforeAll(() => registerBaseItems({ game: 'poe2', count: 6, bases: Object.fromEntries(
    ['Basket Trap', 'Bladed Trap', 'Phantom Kris', 'Claymore', 'Bladed Spear', 'Temple Spear'].map(name => [name, catalog[name]]),
  ) }));
  it.each(['Basket Trap', 'Bladed Trap', 'Phantom Kris', 'Claymore', 'Bladed Spear', 'Temple Spear'])(
    'retains catalog type and handedness for %s in EN/CN/TW without class properties', base => {
      for (const baseType of [base, catalog[base].zh, tw[base]]) {
        for (const properties of [undefined, [
          { name: 'Physical Damage', values: [['25-50', 0]] as [string, number][] },
          { name: 'Attacks per Second', values: [['1.5', 0]] as [string, number][] },
          { name: 'Critical Hit Chance', values: [['10%', 0]] as [string, number][] },
        ]]) {
          const build = parseWeGamePoe2Build({ equipments: { equipments: [{
            id: 'weapon', inventoryId: 'Weapon', baseType, properties,
          }] } });
          const item = Object.values(build.items)[0]!;
          expect(item.baseName, baseType).toBe(base);
          expect(item.weaponStats?.weaponType, baseType).toBe(getBaseItemStats(base, 0, 'poe2')!.weapon!.weaponType);
          expect(item.weaponStats?.twoHanded, baseType).toBe(base === 'Claymore' || base.endsWith(' Trap'));
          if (properties) expect(item.weaponStats?.physicalMin).toBe(25);
        }
      }
    },
  );

  it.each([['Synthetic Trap', 'Trap'], ['Synthetic Spear', 'Spear'], ['Synthetic Kris', 'Dagger']])(
    'recognizes uncatalogued %s by the fallback heuristic', (baseType, weaponType) => {
      const build = parseWeGamePoe2Build({ equipments: { equipments: [{
        id: 'weapon', inventoryId: 'Weapon', baseType, properties: [
          { name: 'Physical Damage', values: [['25-50', 0]] },
          { name: 'Attacks per Second', values: [['1.5', 0]] },
        ],
      }] } });
      expect(Object.values(build.items)[0]!.weaponStats?.weaponType).toBe(weaponType);
    },
  );
});

describe('special jewel WeGame import parity', () => {
  const names = [
    ['浮华', 'The Adorned'], ['可控变形', 'Controlled Metamorphosis'],
    ['聚光之石', 'Grand Spectrum'], ['人格分裂', 'Split Personality'],
    ['天神之音', 'Voices'], ['英雄的悲歌', 'Heroic Tragedy'],
    ['不朽之恨', 'Undying Hate'], ['不朽恨意', 'Undying Hate'],
    ['无根之源', 'From Nothing'], ['抗衡黑暗', 'Against the Darkness'],
    ['抗击黑暗', 'Against the Darkness'], ['信念的棱镜', 'Prism of Belief'],
    ['妄想症', 'Megalomaniac'], ['血肉熔炉', 'Flesh Crucible'],
    ['血肉玄炉', 'Flesh Crucible'], ['深井之心', 'Heart of the Well'], ['泉井之心', 'Heart of the Well'],
    ['苍白王谕', "Pale Sovereign's Demand"],
  ];

  it.each(names)('imports %s as %s and preserves inherent corruption', (zh, en) => {
    const inherent = ['Split Personality', 'Voices', 'From Nothing', 'Prism of Belief', 'Megalomaniac', 'Flesh Crucible', 'Against the Darkness'];
    for (const name of [zh!, toTraditionalZh(zh!), en!]) {
      const build = parseWeGamePoe2Build({
        jewels: { jewel_data: [{ jewel: { display_name: name, name: '红玉', rarity: 3 } }] },
      });
      const item = Object.values(build.items)[0]!;
      expect(item.name).toBe(en);
      if (name !== en) expect(item.nameZh).toBe(name);
      expect(Boolean(item.corrupted)).toBe(inherent.includes(en!));
    }
  });

  it.each([
    { corrupted: true }, { corrupted: 1 }, { corrupted: 'true' }, { corrupted: '已腐化' },
    { is_corrupted: true }, { is_corrupted: '1' }, { isCorrupted: true },
    { mod_descriptions: [{ values: ['已腐化'] }] },
    { mod_descriptions: [{ values: ['Corrupted'] }] },
    { implicitMods: ['已腐化'] }, { corruptedMods: ['+1% to all Elemental Resistances'] },
    { implicitMods: [{ description: '+1% to all Elemental Resistances', flags: { corrupted: true } }] },
  ])('propagates explicit and implicit corruption markers %j', marker => {
    const build = parseWeGamePoe2Build({ jewels: { jewel_data: [{ jewel: {
      name: '红玉', display_name: 'Example Jewel', rarity: 1, ...marker,
    } }] } });
    expect(Object.values(build.items)[0]!.corrupted).toBe(true);
  });

  it.each([undefined, false, 0, 'false', '0'])('does not mark ordinary magic jewels corrupted for %j', corrupted => {
    const build = parseWeGamePoe2Build({ jewels: { jewel_data: [{ jewel: {
      name: '红玉', display_name: 'Example Jewel', rarity: 1, corrupted,
    } }] } });
    expect(Object.values(build.items)[0]!.corrupted).not.toBe(true);
  });

  it('normalizes imported special-jewel modifiers with their mechanical scopes intact', () => {
    const build = parseWeGamePoe2Build({ jewels: { jewel_data: [
      { jewel: { display_name: '浮华', name: '红玉', rarity: 3, mod_descriptions: [{ values: ['含有被腐化的魔法珠宝的珠宝插槽天赋效果提高 100%'] }] } },
      { jewel: { display_name: '可控变形', name: '红玉', rarity: 3, mod_descriptions: [{ values: ['僅影響極小型環內的天賦'] }] } },
      { jewel: { display_name: '聚光之石', name: '红玉', rarity: 3, mod_descriptions: [{ values: ['每顆鑲嵌的聚光之石使最大生命增加 2%'] }] } },
    ] } });
    expect(Object.values(build.items).map(item => item.explicits[0])).toEqual([
      '100% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels',
      'Only affects Passives in Very Small Ring',
      '2% increased Maximum Life per socketed Grand Spectrum',
    ]);
    // Describing Corrupted Magic Jewels does not make The Adorned itself corrupted.
    expect(Object.values(build.items)[0]!.corrupted).not.toBe(true);
  });
});

describe('Tencent 1.0 official names and historical WeGame aliases', () => {
  it.each([
    ['Sandstorm Visage', '禁域面容', '沙瀑面纱', 'Helm', 'Chain Tiara'],
    ['Forbidden Gaze', '荆棘凝视', '禁忌凝视', 'Helm', 'Chain Tiara'],
    ['Guiding Palm', '指引之掌', '引导之掌', 'Weapon', 'Shrine Sceptre'],
    ['Mask of the Sanguimancer', '血咒师面罩', '谜容', 'Helm', 'Face Mask'],
    ["Eshtera's Path", '埃斯特拉的道路', '埃斯特拉的道路', 'Ring', 'Ring'],
  ])('imports official and legacy %s without a loaded unique catalog', (en, official, legacy, inventoryId, base) => {
    for (const name of [official!, legacy!, toTraditionalZh(legacy!)]) {
      const build = parseWeGamePoe2Build({ equipments: { equipments: [{
        name, baseType: '合成基底', frameType: 3, inventoryId,
      }] } });
      const item = Object.values(build.items)[0]!;
      expect(item.name).toBe(en);
      expect(item.nameZh).toBe(name);
      expect(item.baseName).toBe(base);
    }
  });

  const officialClasses: Record<string, string> = {
    Sorceress: '魔巫', Monk: '行者', Ranger: '游侠', Warrior: '战士', Mercenary: '佣兵',
    Witch: '女巫', Huntress: '女猎手', Druid: '德鲁伊', Duelist: '决斗者', Shadow: '暗影',
  };
  const officialAscendancies: Record<string, string> = {
    Stormweaver: '风暴编织者', Chronomancer: '塑时术师', 'Disciple of Varashta': '瓦拉煞的门徒',
    'Martial Artist': '武圣', Invoker: '祈求者', 'Acolyte of Chayula': '夏乌拉追随者',
    Deadeye: '锐眼', Pathfinder: '追猎者', Titan: '泰坦', Warbringer: '战争使者',
    'Smith of Kitava': '奇塔弗匠师', Tactician: '战术家', Witchhunter: '猎巫人',
    'Gemling Legionnaire': '古灵使徒斗士', Infernalist: '驱炎使', 'Blood Mage': '命源法师',
    Lich: '巫妖', 'Abyssal Lich': '深渊巫妖', Amazon: '亚马逊', 'Spirit Walker': '灵魂行者',
    Ritualist: '仪祭师', Oracle: '神谕者', Shaman: '萨满', 'Master at Arms': '武器大师',
    Knight: '骑士', Assassin: '刺客', Infiltrator: '潜行者',
  };
  const legacyNames: Record<string, string[]> = {
    Monk: ['武僧'], Shadow: ['暗影刺客'], Chronomancer: ['时空法师'],
    'Disciple of Varashta': ['瓦拉什塔门徒'], 'Martial Artist': ['武术家'],
    'Acolyte of Chayula': ['夏乌拉侍僧'], 'Smith of Kitava': ['奇塔弗铁匠'],
    'Gemling Legionnaire': ['宝石军团', '宝石军团长'], Infernalist: ['炼狱师'],
    'Blood Mage': ['血法师'], Ritualist: ['仪式师'], Infiltrator: ['潜入者'],
  };

  it('imports every official class/ascendancy with both historical and updated class catalogs', () => {
    const original = getClassesForGame('poe2');
    const updated = original.map(c => ({ ...c, name: { ...c.name, zh: officialClasses[c.id]! },
      ascendancies: c.ascendancies.map(a => ({ ...a, name: { ...a.name, zh: officialAscendancies[a.id]! } })),
    }));
    try {
      for (const catalog of [original, updated]) {
        registerClassesData('poe2', catalog);
        for (const c of original) {
          for (const name of [c.name.zh, officialClasses[c.id]!, ...(legacyNames[c.id] ?? [])]) {
            const build = parseWeGamePoe2Build({ roleInfo: { role: { class_name: name } } });
            expect(build.classId, name).toBe(c.id);
            expect(build.ascendancyId, name).toBe('');
          }
          for (const a of c.ascendancies) {
            for (const name of [a.name.zh, officialAscendancies[a.id]!, ...(legacyNames[a.id] ?? [])]) {
              const build = parseWeGamePoe2Build({ roleInfo: { role: { class_name: name } } });
              expect(build.classId, name).toBe(c.id);
              expect(build.ascendancyId, name).toBe(a.id);
            }
          }
        }
      }
    } finally {
      registerClassesData('poe2', original);
    }
  });
});

describe('wegameImporter URL & markup helpers', () => {
  it('extracts share hashes from WeGame PoE 2 helper URLs', () => {
    const code = 'ExampleShareCode1234567890_ABCDEF-xyz';
    expect(extractWeGamePoe2ShareCode(`https://www.wegame.com.cn/helper/poe2/#/share/${code}`)).toBe(code);
    expect(extractWeGamePoe2ShareCode(`https://wegame.com.cn/helper/poe2/#/share/${code}?from=test`)).toBe(code);
    expect(isWeGamePoe2ShareUrl(`https://www.wegame.com.cn/helper/poe2/#/share/${code}`)).toBe(true);
    expect(isWeGamePoe2ShareUrl('https://pobb.in/abc12345')).toBe(false);
    expect(extractWeGamePoe2ShareCode('https://example.test/share/short')).toBeNull();
  });

  it('strips PoE 2 inline keyword markup cleanly', () => {
    expect(cleanWeGameMarkup('[Resistances|闪电抗性] +37%')).toBe('闪电抗性 +37%');
    expect(cleanWeGameMarkup('[ShamanOnlyMods|羁绊]： +40 生命上限')).toBe('羁绊： +40 生命上限');
    expect(cleanWeGameMarkup('• 获得技能：<underline>{卡古兰残片}')).toBe('• 获得技能：卡古兰残片');
  });

  it('normalizes PoE 2 WeGame Chinese stat lines into canonical English mods', () => {
    expect(normalizeStatLineToEn('+45 生命上限')).toBe('+45 to maximum Life');
    expect(normalizeStatLineToEn('[ShamanOnlyMods|羁绊]： +40 生命上限')).toBe('Bonded: +40 to maximum Life');
    expect(normalizeStatLineToEn('[ShamanOnlyMods|羁绊]： +40 魔力上限')).toBe('Bonded: +40 to maximum Mana');
    expect(normalizeStatLineToEn('+297 点[Evasion|闪避]值')).toBe('+297 to Evasion Rating');
    expect(normalizeStatLineToEn('[Evasion|闪避]值提高 109%')).toBe('109% increased Evasion Rating');
    expect(normalizeStatLineToEn('[Resistances|闪电抗性] +37%')).toBe('+37% to Lightning Resistance');
    expect(normalizeStatLineToEn('所有[ElementalDamage|元素][Resistances|抗性] +16%')).toBe(
      '+16% to all Elemental Resistances',
    );
    expect(normalizeStatLineToEn('[CriticalDamageBonus|暴击伤害加成]提高 26%')).toBe(
      '+26% to Global Critical Strike Multiplier',
    );
    expect(normalizeStatLineToEn('该武器的[Attack|攻击]穿透 18% 的火焰抗性')).toBe(
      'Damage Penetrates 18% Fire Resistance',
    );
  });
});

describe('parseWeGamePoe2Build', () => {
  it('canonicalizes perfect iron runes and separates catalyst quality from ordinary quality', () => {
    const build = parseWeGamePoe2Build({
      roleInfo: { role: { name: 'ExampleHero', level: 80, class_name: 'Monk' } },
      equipments: { equipments: [
        { id: 'body', inventoryId: 'BodyArmour', baseType: 'Simple Robe', frameType: 2,
          properties: [{ name: '品质', values: [['+20%', 1]] }],
          sockets: [{ group: 0 }, { group: 1 }],
          socketedItems: [{ baseType: '完美钢铁符文' }, { baseType: '完美钢铁符文' }],
        },
        ...['Ring', 'Amulet'].map(inventoryId => ({ id: inventoryId, inventoryId,
          baseType: inventoryId === 'Ring' ? 'Gold Ring' : 'Gold Amulet', frameType: 2,
          properties: [{ name: '[Quality|品质]（[Lightning|闪电]词缀）', values: [['+20%', 1] as [string, number]] }],
          explicitMods: ['+37% 闪电抗性'],
        })),
      ] },
    });
    expect(build.items[build.equipped['Body Armour']!]!).toMatchObject({
      quality: 20, runes: ['Perfect Iron Rune', 'Perfect Iron Rune'],
    });
    for (const slot of ['Ring 1', 'Amulet'] as const) {
      const item = build.items[build.equipped[slot]!]!;
      const expected = { quality: 0, catalyst: "Esh's", catalystQuality: 20,
        explicits: ['+37% to Lightning Resistance'] };
      expect(item).toMatchObject(expected);
      const text = formatItemToPobText(item, 'poe2');
      const reparsed = parseItemText(text, undefined, 'poe2')!;
      expect(reparsed).toMatchObject(expected);
      expect(formatItemToPobText(reparsed, 'poe2')).toBe(text);
    }
  });

  it('converts a synthetic WeGame PoE 2 bundle into a complete WebPoB Build', () => {
    const bundle: WeGamePoe2Bundle = {
      shareCode: 'SyntheticShareCode0000000001',
      roleInfo: {
        role: {
          role_id: '100001',
          name: 'TestExile',
          level: 95,
          class_name: 'Stormweaver',
        },
      },
      roleProfile: {
        skills: [{ name: 'spark', total_dps: '123456' }],
      },
      talentTree: {
        talent_tree: {
          hashes: [1001, 1002, 1003],
          specialisations: {
            set1: [2001, 2002],
            set2: [3001, 3002],
          },
          quest_stats: ['+20 生命上限', '[Resistances|火焰抗性] +10%'],
        },
      },
      equipments: {
        equipments: [
          {
            id: 'aaaa111122223333',
            inventoryId: 'BodyArmour',
            frameType: 2,
            rarity: 'Rare',
            name: '测试护甲',
            baseType: '滑击背心',
            properties: [
              { name: '[Quality|品质]', values: [['+20%', 1]] },
              { name: '[Evasion|闪避值]', values: [['2400', 1]] },
            ],
            explicitMods: [
              { description: '+85 生命上限' },
              { description: '[Resistances|闪电抗性] +37%' },
            ],
            runeMods: ['[ShamanOnlyMods|羁绊]： +40 生命上限'],
          },
          {
            id: 'bbbb111122223333',
            inventoryId: 'Weapon',
            frameType: 2,
            rarity: 'Rare',
            name: '测试武器',
            baseType: '翱翔战矛',
            properties: [
              { name: '[Physical|物理]伤害', values: [['40-80', 1]] },
              { name: '[Critical|暴击]率', values: [['6.50%', 0]] },
              { name: '每秒攻击次数', values: [['2.10', 1]] },
            ],
            explicitMods: [{ description: '[Attack|攻击]速度提高 20%' }],
          },
          {
            id: 'cccc111122223333',
            inventoryId: 'Flask',
            frameType: 1,
            rarity: 'Magic',
            baseType: '融冰咒符',
            properties: [{ name: '咒符', values: [] }],
            implicitMods: [{ description: '陷入[Frozen|冻结]时自动使用' }],
          },
          {
            id: 'dddd111122223333',
            inventoryId: 'Flask',
            frameType: 3,
            rarity: 'Unique',
            baseType: '终极生命药剂',
            properties: [],
          },
        ],
      },
      skills: {
        skills: [
          {
            inventoryId: 'SkillSlots',
            baseType: 'Spark',
            properties: [
              { name: '等级', values: [['21', 1]] },
              { name: '品质', values: [['+20%', 1]] },
            ],
            socketedItems: [
              {
                baseType: 'Controlled Destruction II',
                properties: [{ name: '等级', values: [['20(最高等级)', 0]] }],
              },
            ],
          },
        ],
      },
      jewels: {
        jewel_data: JSON.stringify([
          {
            socket_id: 'PassiveJewel_4',
            socket_name: '珠宝插槽4',
            jewel: {
              id: 'eeee111122223333',
              display_name: '测试珠宝',
              name: '宝钻',
              rarity: 3,
              mod_descriptions: [{ type: 0, values: ['[Gain|获得]相当于伤害 10% 的额外[Cold|冰霜]伤害'] }],
            },
          },
        ]),
      },
    };

    const build = parseWeGamePoe2Build(bundle);
    expect(build.game).toBe('poe2');
    expect(build.level).toBe(95);
    expect(build.ascendancyId).toBe('Stormweaver');
    expect(build.tree.allocatedNodeIds).toEqual(expect.arrayContaining([1001, 1002, 1003]));
    expect(build.tree.weaponSet1NodeIds).toEqual([2001, 2002]);
    expect(build.tree.weaponSet2NodeIds).toEqual([3001, 3002]);

    const bodyId = build.equipped['Body Armour'];
    expect(bodyId).toBeDefined();
    expect(build.items[bodyId!]!.armourStats?.evasion).toBe(2400);
    expect(build.items[bodyId!]!.localStatsPrecomputed).toBe(true);
    expect(build.items[bodyId!]!.explicits).toContain('+85 to maximum Life');
    expect(build.items[bodyId!]!.implicits).toContain('Bonded: +40 to maximum Life');

    const wepId = build.equipped['Weapon 1'];
    expect(wepId).toBeDefined();
    expect(build.items[wepId!]!.weaponStats?.physicalMax).toBe(80);
    expect(build.items[wepId!]!.weaponStats?.attacksPerSecond).toBe(2.1);

    expect(build.equipped['Charm 1']).toBeDefined();
    expect(build.equipped['Flask 1']).toBeDefined();
    expect(build.skills.length).toBeGreaterThanOrEqual(1);
    expect(build.skills[0]!.gems[0]!.level).toBe(21);
    expect(build.skills[0]!.gems[0]!.quality).toBe(20);
    expect(build.notes).toContain('123,456');
    expect(build.notes).toContain('测试珠宝');
  });

  it('parses Sceptre native Spirit property, selects Weapon Set 2 when needed, and respects item-granted 0-Spirit auras', () => {
    const bundle: WeGamePoe2Bundle = {
      roleInfo: {
        role: { role_id: '20001', name: 'SpiritTester', level: 96, class_name: 'Spirit Walker' },
      },
      talentTree: {
        talent_tree: {
          hashes: [4367, 26294],
          quest_stats: [
            '+100 [Spirit|精魂]',
            '+20 生命上限',
            '生命上限提高 5%',
            '[Resistances|闪电抗性] +10%',
            '+5 [Strength|力量]',
            '魔力再生率提高 25%',
            '59 个[BrokenFace|毁面首领]',
          ],
        },
      },
      equipments: {
        equipments: [
          {
            id: 'amulet1',
            inventoryId: 'Amulet',
            frameType: 2,
            baseType: '翠玉项链',
            explicitMods: [{ description: '+33 [Spirit|精魂]' }],
          },
          {
            id: 'sceptre1',
            inventoryId: 'Offhand2',
            frameType: 3,
            name: '神圣之火',
            baseType: '圣地权杖',
            properties: [{ name: '[Spirit|精魂]', type: 25, values: [['115', 1]] }],
            runeMods: ['该装备[Spirit|精魂]提高 15%'],
          },
        ],
      },
      skills: {
        skills: [
          {
            inventoryId: null,
            baseType: 'Herald of Ice',
            properties: [{ name: '等级', values: [['19', 0]] }],
          },
          {
            inventoryId: 'SkillSlots',
            baseType: 'Archmage',
            properties: [
              { name: '等级', values: [['20', 0]] },
              { name: '保留', values: [['150 [Spirit|精魂]', 0]] },
            ],
          },
        ],
      },
    };

    const build = parseWeGamePoe2Build(bundle);
    const sceptreId = build.equipped['Weapon 2 Swap'];
    expect(sceptreId).toBeDefined();
    expect(build.items[sceptreId!]!.implicits).toContain('+115 to Spirit');
    expect(build.items[sceptreId!]!.implicits.some((l) => l.includes('提高 15%'))).toBe(false);
    expect(build.activeWeaponSet).toBe(2);
    expect(build.skills[0]!.gems[0]!.spiritReservationOverride).toBe(0);
    expect(build.skills[1]!.gems[0]!.spiritReservationOverride).toBe(150);
    expect(build.config.customMods).toContain('+5 to Strength');
    expect(build.config.customMods).toContain('25% increased Mana Regeneration Rate');
    // Fixed campaign baselines already in POE2_RULESET must NOT be double-counted in customMods
    expect(build.config.customMods).not.toContain('+20 to maximum Life');
    expect(build.config.customMods).not.toContain('5% increased maximum Life');
    expect(build.config.customMods).not.toContain('+10% to Lightning Resistance');
    expect(build.config.customMods).not.toContain('+100 to Spirit');
    expect(build.config.customMods).not.toContain('毁面首领');
  });

  it('parses skill_overrides, slot-safe uniques, anoints, Morior/Mageblood/Kalandra, Ward props, exact jewel sockets, and quest deltas', () => {
    const bundle: WeGamePoe2Bundle = {
      roleInfo: {
        role: { role_id: '30001', name: 'CnOracleTester', level: 97, class_name: 'Gemling Legionnaire' },
      },
      talentTree: {
        talent_tree: {
          hashes: [26196, 10001, 10002, 10003],
          skill_overrides: {
            '10001': { id: 'strength', name: '力量', grantedStrength: 5, stats: ['+5 [Strength|力量]'] },
            '10002': { id: 'dexterity', name: '敏捷', grantedDexterity: 5, stats: ['+5 [Dexterity|敏捷]'] },
            '10003': { id: 'intelligence', name: '智慧', grantedIntelligence: 5, stats: ['+5 [Intelligence|智慧]'] },
          },
          quest_stats: [
            '+70 [Spirit|精魂]',
            '+40 生命上限',
            '生命上限提高 10%',
            '[Resistances|火焰抗性] +15%',
          ],
        },
      },
      equipments: {
        equipments: [
          {
            id: 'belt_darkness',
            inventoryId: 'Belt',
            frameType: 3,
            rarity: 'Unique',
            name: '夜临',
            baseType: '精致腰带',
            explicitMods: [{ description: '镶嵌的增幅器物品效果提高 95%' }],
          },
          {
            id: 'body_morior',
            inventoryId: 'BodyArmour',
            frameType: 3,
            rarity: 'Unique',
            name: '无生之辱',
            baseType: '恢弘盛装',
            sockets: [{ group: 0 }, { group: 1 }, { group: 2 }, { group: 3 }, { group: 4 }],
            socketedItems: [
              { baseType: '狐狸雕像', explicitMods: ['镶嵌在该物品上的雕像获得其自身的绑定词缀的强化效果'] },
              { baseType: '符文', explicitMods: ['+10 生命上限'] },
              { baseType: '符文', explicitMods: ['+10 生命上限'] },
              { baseType: '符文', explicitMods: ['+10 生命上限'] },
              { baseType: '符文', explicitMods: ['+10 生命上限'] },
            ],
            properties: [{ name: '[Ward|符文结界]', type: 54, values: [['1722', 1]] }],
            explicitMods: [
              { description: '每个镶嵌的插槽全局[Armour|护甲]，[Evasion|闪避]与[EnergyShield|能量护盾]提高 11%' },
              { description: '每个镶嵌的插槽使[Spirit|精魂] +14' },
            ],
            runeMods: [
              '镶嵌在该物品上的[Idol|雕像]获得其自身的[ShamanOnlyMods|绑定]词缀的强化效果',
              '生命上限总降 45%',
            ],
          },
          {
            id: 'ring_kalandra',
            inventoryId: 'Ring',
            frameType: 3,
            rarity: 'Unique',
            name: '卡兰德之触',
            baseType: '戒指',
            explicitMods: [{ description: '映射另一枚戒指' }],
          },
          {
            id: 'ring_estra',
            inventoryId: 'Ring2',
            frameType: 3,
            rarity: 'Unique',
            name: '埃斯特拉的道路',
            baseType: '戒指',
            explicitMods: [
              { description: '每件有[Lightning|闪电][Resistances|抗性]词缀的[Equipped|装备物品]，使[Fire|火焰]与[Cold|冰霜][Resistances|抗性] +10%' },
            ],
            socketedItems: [
              {
                name: '嵌套蓝玉',
                baseType: '蓝玉',
                properties: [{ name: '珠宝', values: [] }],
                explicitMods: [{ description: '[EnergyShield|能量护盾]上限提高 20%' }],
              },
            ],
          },
          {
            id: 'amulet_anoint',
            inventoryId: 'Amulet',
            frameType: 2,
            rarity: 'Rare',
            name: '涂油项链',
            baseType: '失神项链',
            enchantMods: [
              { description: '配置 [DeliriumAnoint_Paragon|典范]' },
              { description: '配置 [evasion_and_energy_shield25|诡计面纱]' },
            ],
            explicitMods: [{ description: '你的抗性上限为 79%' }],
          },
        ],
      },
      jewels: {
        jewel_data: JSON.stringify([
          {
            socket_id: 'PassiveJewel_18',
            socket_name: '珠宝插槽18',
            jewel: {
              id: 'jewel_atd',
              display_name: '抗衡黑暗',
              name: '失落的宝钻',
              rarity: 3,
              mod_descriptions: [
                {
                  type: 0,
                  values: [
                    '范围内的核心天赋同时提供 +12 [Spirit|精魂]',
                    '范围内的核心天赋同时提供 [Strength|力量]提高 2%',
                    '将范围升级为极大型',
                  ],
                },
              ],
            },
          },
          {
            socket_id: 'PassiveJewel_30',
            socket_name: '珠宝插槽30',
            jewel: {
              id: 'jewel_extra',
              display_name: '额外翡翠',
              name: '翡翠',
              rarity: 2,
              mod_descriptions: [{ type: 0, values: ['[Evasion|闪避值]提高 20%'] }],
            },
          },
        ]),
      },
    };

    const build = parseWeGamePoe2Build(bundle);

    // 1. skill_overrides -> attributeOverrides
    expect(build.tree.attributeOverrides).toEqual({ 10001: 'str', 10002: 'dex', 10003: 'int' });

    // 2. Slot-safe unique lookup: Belt "夜临" MUST map to Darkness Enthroned, never Nightfall shield
    const belt = build.items[build.equipped.Belt!]!;
    expect(belt.name).toBe('Darkness Enthroned');
    expect(belt.baseName).toBe('Fine Belt');
    expect(belt.nameZh).toBe('夜临');
    expect(belt.armourStats?.blockChance).toBeUndefined();
    expect(belt.explicits).toContain('95% increased effect of Socketed Augment Items');

    // 3. Morior Invictus sockets, Runic Ward property, Fox Idol Bonded unlock, and less maximum Life
    const body = build.items[build.equipped['Body Armour']!]!;
    expect(body.name).toBe('Morior Invictus');
    expect(body.filledSocketCount).toBe(5);
    expect(body.armourStats?.ward).toBe(1722);
    expect(body.armourStats?.armour).toBeUndefined();
    expect(body.explicits).toContain('11% increased Global Armour, Evasion and Energy Shield per Socket filled');
    expect(body.explicits).toContain('+14 to Spirit per Socket filled');
    expect(body.implicits).toContain('Idols socketed in this item gain the benefits of their Bonded modifiers');
    expect(body.runes).toContain('Fox Idol');
    expect(body.implicits).toContain('45% less maximum Life');

    // 4. Kalandra's Touch + Eshtera's Path + equipment-socketed Jewel extraction
    const ring1 = build.items[build.equipped['Ring 1']!]!;
    expect(ring1.name).toBe("Kalandra's Touch");
    expect(ring1.explicits).toContain('Reflects your other Ring');
    const ring2 = build.items[build.equipped['Ring 2']!]!;
    expect(ring2.name).toBe("Eshtera's Path");
    expect(ring2.explicits).toContain(
      '+10% to Fire and Cold Resistances per Equipped Item with a Lightning Resistance Modifier',
    );
    expect(ring2.explicits).toContain('20% increased maximum Energy Shield');

    // 5. Anoint (DeliriumAnoint key + raw nodeId Chinese lookup) & max-res override
    const amulet = build.items[build.equipped.Amulet!]!;
    expect(amulet.implicits).toContain('Allocates Paragon');
    expect(amulet.implicits).toContain('Allocates Subterfuge Mask');
    expect(amulet.explicits).toContain('Your Maximum Resistances are 79%');

    // 6. Exact PassiveJewel_18 -> node 26196 + radius normalization + overflow jewel preservation
    const atdId = build.tree.socketedJewels?.[26196];
    expect(atdId).toBeDefined();
    const atd = build.items[atdId!]!;
    expect(atd.name).toBe('Against the Darkness');
    expect(atd.baseName).toBe('Time-Lost Diamond');
    expect(atd.explicits).toContain('Notable Passive Skills in Radius also grant +12 to Spirit');
    expect(atd.explicits).toContain('Notable Passive Skills in Radius also grant 2% increased Strength');
    expect(atd.explicits).toContain('Upgrades radius to Very Large');
    expect(build.config.customMods).toContain('20% increased Evasion Rating');

    // 7. Quest stat net deltas over PoE 2 campaign baselines
    expect(build.config.customMods).toContain('-30 to Spirit');
    expect(build.config.customMods).toContain('+20 to maximum Life');
    expect(build.config.customMods).toContain('5% increased maximum Life');
    expect(build.config.customMods).toContain('+5% to Fire Resistance');
  });

  it('normalizes PoE 2 Mageblood Legacies, signed max resists, and Atziri Disdain ES gain', () => {
    expect(normalizeStatLineToEn('[LegacyOfBismuth|灰岩] 继承')).toBe('Legacy of Bismuth');
    expect(
      normalizeStatLineToEn('你每拥有一个重复的[MagesLegacy|法师遗产]，所有[MagesLegacy|法师遗产]效果提高 41%'),
    ).toBe("All Mage's Legacies have 41% increased effect per duplicate Mage's Legacy you have");
    expect(normalizeStatLineToEn('-1% [MaximumResistances|元素抗性上限]')).toBe(
      '-1% to all maximum Elemental Resistances',
    );
    expect(normalizeStatLineToEn('+2%[MaximumResistances|闪电抗性上限]')).toBe(
      '+2% to maximum Lightning Resistance',
    );
    expect(normalizeStatLineToEn('获得等同生命上限 28% 的额外能量护盾')).toBe(
      'Gain 28% of Maximum Life as Extra Maximum Energy Shield',
    );
    expect(normalizeStatLineToEn('可以从暗影的起点配置天赋技能')).toBe(
      "Can Allocate Passive Skills from the Shadow's starting point",
    );
    expect(normalizeStatLineToEn('未连结至天赋树的技能，仍然可以在范围内配置')).toBe(
      'Passives in Radius can be Allocated without being connected to your tree',
    );
    expect(normalizeStatLineToEn('配置 2 个[SinisterJewelSockets|恶劣之][Jewel|珠宝]插槽')).toBe(
      'Allocates 2 Sinister Jewel sockets',
    );
  });

  it('exports valid PoB2 XML classId/ascendClassId, canonical CN rare/Runeforged bases, Ward, and Jewel Radius headers', () => {
    const bundle: WeGamePoe2Bundle = {
      roleInfo: {
        role: { role_id: '40001', name: 'Pob2ExportTester', level: 98, class_name: 'Gemling Legionnaire' },
      },
      talentTree: {
        talent_tree: {
          hashes: [26196, 61834, 32763],
        },
      },
      equipments: {
        equipments: [
          {
            id: 'helm_kamasa',
            inventoryId: 'Helm',
            frameType: 2,
            rarity: 'Rare',
            name: '测试头冠',
            baseType: '卡马萨冠冕',
            properties: [{ name: '[EnergyShield|能量护盾]', values: [['520', 1]] }],
          },
          {
            id: 'focus_tasalian',
            inventoryId: 'Offhand',
            frameType: 2,
            rarity: 'Rare',
            name: '测试法器',
            baseType: '塔萨里奥法器',
            properties: [{ name: '[EnergyShield|能量护盾]', values: [['356', 1]] }],
          },
          {
            id: 'gloves_runic',
            inventoryId: 'Gloves',
            frameType: 2,
            rarity: 'Rare',
            name: '符文手套',
            baseType: '符文海妖之鳞手套',
            properties: [{ name: '[Ward|符文结界]', type: 54, values: [['420', 1]] }],
          },
        ],
      },
      jewels: {
        jewel_data: JSON.stringify([
          {
            socket_id: 'PassiveJewel_18',
            jewel: {
              id: 'fn_ci',
              display_name: '无根之源',
              name: '宝钻',
              rarity: 3,
              mod_descriptions: [
                {
                  type: 0,
                  values: ['[passive_keystone_chaos_inoculation|异灵之体]范围内的天赋可以在\n未连结至天赋树的情况下配置'],
                },
              ],
            },
          },
          {
            socket_id: 'PassiveJewel_5',
            jewel: {
              id: 'cm_ring',
              display_name: '可控变形',
              name: '宝钻',
              rarity: 3,
              mod_descriptions: [
                {
                  type: 0,
                  values: [
                    '只影响巨大环形范围内的天赋',
                    '未连结至天赋树的技能，仍然可以在范围内配置',
                  ],
                },
              ],
            },
          },
          {
            socket_id: 'PassiveJewel_17',
            jewel: {
              id: 'sp_shadow',
              display_name: '人格分裂',
              name: '红玉',
              rarity: 3,
              mod_descriptions: [{ type: 0, values: ['可以从暗影的起点配置天赋技能'] }],
            },
          },
        ]),
      },
    };

    const build = parseWeGamePoe2Build(bundle);
    expect(build.items[build.equipped.Helmet!]!.baseName).toBe('Kamasan Tiara');
    expect(build.items[build.equipped['Weapon 2']!]!.baseName).toBe('Tasalian Focus');
    expect(build.items[build.equipped.Gloves!]!.baseName).toBe('Sirenscale Gloves');
    expect(build.items[build.tree.socketedJewels![26196]!]!.explicits).toContain(
      'Passives in radius of Chaos Inoculation can be Allocated without being connected to your tree',
    );
    expect(build.items[build.tree.socketedJewels![32763]!]!.explicits).toContain(
      "Can Allocate Passive Skills from the Shadow's starting point",
    );

    const xml = buildToPobXml(build);
    expect(xml).toContain('classId="4" ascendClassId="3" classInternalId="9" ascendancyInternalId="Mercenary3"');
    expect(xml).toContain('Ward: 420');
    expect(xml).toContain('Radius: Small');
    expect(xml).toContain('Radius: Variable');
  });

  it('exports PoE 2 Sceptre Spirit as a Spirit: <N> header instead of an implicit line (Wave 6J)', () => {
    const bundle: WeGamePoe2Bundle = {
      roleInfo: { role: { name: 'SceptreTest', level: 95, class_name: 'Infernalist' } },
      equipments: {
        equipments: [
          {
            id: 'sceptre_0001',
            inventoryId: 'Offhand',
            frameType: 3,
            rarity: 'Unique',
            name: '神圣之火',
            baseType: '圣地权杖',
            properties: [{ name: '[Spirit|精魂]', type: 25, values: [['164', 1]] }],
            explicitMods: [{ description: '在场范围提高 50%' }],
          },
        ],
      },
    };

    const build = parseWeGamePoe2Build(bundle);
    const sceptre = build.items[build.equipped['Weapon 2']!]!;
    expect(sceptre.baseName).toBe('Shrine Sceptre');
    expect(sceptre.implicits).toContain('+164 to Spirit');

    const xml = buildToPobXml(build);
    expect(xml).toContain('Spirit: 164');
    expect(xml).toContain('Implicits: 0');
    expect(xml).not.toContain('+164 to Spirit');

    // Lossless round-trip back through xmlToBuild / parseItemText
    const reparsed = xmlToBuild(xml);
    const reparsedSceptre = reparsed.items[reparsed.equipped['Weapon 2']!]!;
    expect(reparsedSceptre.implicits).toContain('+164 to Spirit');
  });

  it('extracts WeGame support gem 额外保留 (Additional Spirit Reservation, e.g. 吞灵 I +15 Spirit)', () => {
    const bundle: WeGamePoe2Bundle = {
      roleInfo: { role: { name: 'TitanSpiritTest', level: 91, class_name: 'Titan' } },
      skills: {
        skills: [
          {
            inventoryId: 'SkillSlots',
            baseType: '装甲回收',
            properties: [
              { name: '等级', values: [['18', 1]] },
              { name: '保留', values: [['30 [Spirit|精魂]', 0]] },
            ],
            socketedItems: [
              {
                baseType: '吞灵 I',
                support: true,
                properties: [
                  { name: '[SupportGem|辅助], [Buff|增益], [Persistent|永久性]', values: [] },
                  { name: '额外保留', values: [['15 [Spirit|精魂]', 0]] },
                ],
              },
            ],
          },
        ],
      },
    };

    const build = parseWeGamePoe2Build(bundle);
    expect(build.skills).toHaveLength(1);
    expect(build.skills[0]!.gems[0]!.spiritReservationOverride).toBe(30);
    expect(build.skills[0]!.gems[1]!.spiritReservationOverride).toBe(15);
  });

  it('parses Decree of Loyalty, From Nothing plain/bracket fallback, Heroic Tragedy Medved, empty Megalomaniac, and WS2 grantedSkills', () => {
    const bundle: WeGamePoe2Bundle = {
      roleInfo: { role: { name: 'SyntheticGemling', level: 98, class_name: '宝石军团长' } },
      talentTree: {
        talent_tree: {
          hashes: [26725, 7960, 46882, 55190, 26196],
        },
      },
      equipments: {
        equipments: [
          {
            id: 'body_decree_001',
            inventoryId: 'BodyArmour',
            frameType: 3,
            rarity: 'Unique',
            name: '忠诚法令',
            baseType: '远古链甲',
            properties: [
              { name: '[Armour|护甲]', values: [['880', 1]] },
              { name: '[EnergyShield|能量护盾]', values: [['340', 1]] },
            ],
            explicitMods: [
              { description: '+5% [MaximumResistances|混沌抗性上限]' },
              { description: '每有高于 0% 的 1% [Chaos|混沌][Resistances|抗性]上限，将生命上限的 1% [StatConversion|转化]为双倍的[Armour|护甲]' },
              { description: '具有[EnergyShield|能量护盾]时，以[Armour|护甲]的 212% 防守' },
              { description: '持续伤害无法穿透你的[EnergyShield|能量护盾]' },
            ],
          },
          {
            id: 'staff_ws2_001',
            inventoryId: 'Weapon2',
            frameType: 2,
            rarity: 'Rare',
            name: '测试法杖',
            baseType: '鸣谐长杖',
            grantedSkills: [
              { name: '获得技能', values: [['等级 18 威能法印', 25]] },
            ],
            explicitMods: [{ description: '法术伤害提高 100%' }],
          },
        ],
      },
      jewels: {
        jewel_data: JSON.stringify([
          {
            socket_id: 'PassiveJewel_12',
            socket_name: '珠宝插槽12',
            jewel: {
              id: 'mega_empty_001',
              display_name: '妄想症',
              name: '宝钻',
              rarity: 3,
              mod_descriptions: [],
            },
          },
          {
            socket_id: 'PassiveJewel_13',
            socket_name: '珠宝插槽13',
            jewel: {
              id: 'from_nothing_plain_001',
              display_name: '无根之源',
              name: '宝钻',
              rarity: 3,
              mod_descriptions: [
                { type: 0, values: ['[passive_keystone_zealots_oath|狂热者誓言]范围内的天赋可以在\n未连结至天赋树的情况下配置'] },
              ],
            },
          },
          {
            socket_id: 'PassiveJewel_18',
            socket_name: '珠宝插槽18',
            jewel: {
              id: 'heroic_medved_001',
              display_name: '英雄的悲歌',
              name: '永恒珠宝',
              rarity: 3,
              mod_descriptions: [
                { type: 0, values: ['纪念 4210 件梅德韦德世系值得传唱的事迹\n范围内的天赋被卡古兰抑制'] },
              ],
            },
          },
        ]),
      },
      skills: {
        skills: [
          {
            inventoryId: null,
            baseType: '威能法印',
            properties: [{ name: '等级', values: [['18', 1]] }],
            socketedItems: [],
          },
          {
            inventoryId: 'SkillSlots',
            baseType: '烈焰爆破',
            properties: [{ name: '等级', values: [['20', 1]] }],
            socketedItems: [],
          },
        ],
      },
    };

    const build = parseWeGamePoe2Build(bundle);
    const body = build.items[build.equipped['Body Armour']!]!;
    expect(body.name).toBe('Decree of Loyalty');
    expect(body.baseName).toBe('Ancient Mail');
    expect(body.explicits).toContain(
      'Convert 1% of maximum Life to twice as much Armour per 1% Chaos Resistance above 0%',
    );
    expect(body.explicits).toContain('Defend with 212% of Armour while you have Energy Shield');
    expect(body.explicits).toContain('Damage over Time cannot bypass your Energy Shield');

    const sigilGroup = build.skills.find((sg) => sg.gems[0]?.gemId === 'poe2_sigilofpower');
    expect(sigilGroup?.weaponSets).toEqual([2]);

    const fromNothing = build.items[build.tree.socketedJewels![55190]!]!;
    expect(fromNothing.name).toBe('From Nothing');
    expect(fromNothing.explicits).toContain(
      "Passives in radius of Zealot's Oath can be Allocated without being connected to your tree",
    );

    const heroic = build.items[build.tree.socketedJewels![26196]!]!;
    expect(heroic.name).toBe('Heroic Tragedy');
    expect(heroic.explicits.join('\n')).toContain('by the line of Medved');

    const megalomaniac = build.items[build.tree.socketedJewels![46882]!]!;
    expect(megalomaniac.name).toBe('Megalomaniac');
    expect(megalomaniac.explicits).toHaveLength(0);
    expect(build.notes).toContain('WeGame API omitted anointed notables');
  });
});

describe('fetchWeGamePoe2Build retry & bounded concurrency (WG_COMM_ERR_SEND)', () => {
  it('classifies transient WeGame RPC & HTTP errors accurately', () => {
    expect(isRetryableWeGameRpcError('WG_COMM_ERR_SEND')).toBe(true);
    expect(isRetryableWeGameRpcError('RequestFail')).toBe(true);
    expect(isRetryableWeGameRpcError('REQUEST_FAIL')).toBe(true);
    expect(isRetryableWeGameRpcError('HTTP 429', 429)).toBe(true);
    expect(isRetryableWeGameRpcError('HTTP 503', 503)).toBe(true);
    expect(isRetryableWeGameRpcError('INVALID_SHARE_CODE', 200)).toBe(false);
  });

  it('retries transient GetJewels RequestFail errors sequentially after GetSkills and recovers socketed jewels', async () => {
    const shareCode = 'SyntheticJewelRetry1234567890_AB';
    let jewelAttempts = 0;
    let skillsInFlight = false;
    let jewelsOverlapSkills = false;
    const callOrder: string[] = [];
    const sleeps: number[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = decodeURIComponent(String(input));
      if (url.includes('/GetRoleInfo')) {
        callOrder.push('GetRoleInfo');
        return new Response(
          JSON.stringify({
            result: { error_code: 0 },
            role: { role_id: '77', name: 'JewelRetryHero', level: 94, class_name: 'Infiltrator' },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/GetTalentTree')) {
        callOrder.push('GetTalentTree');
        return new Response(
          JSON.stringify({
            result: { error_code: 0 },
            talent_tree: { hashes: [26196] },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/GetEquipments')) {
        callOrder.push('GetEquipments');
        return new Response(JSON.stringify({ result: { error_code: 0 }, equipments: [] }), { status: 200 });
      }
      if (url.includes('/GetSkills')) {
        callOrder.push('GetSkills');
        skillsInFlight = true;
        await Promise.resolve();
        skillsInFlight = false;
        return new Response(JSON.stringify({ result: { error_code: 0 }, skills: [] }), { status: 200 });
      }
      if (url.includes('/GetJewels')) {
        if (skillsInFlight) jewelsOverlapSkills = true;
        jewelAttempts++;
        callOrder.push(`GetJewels#${jewelAttempts}`);
        if (jewelAttempts <= 2) {
          return new Response(
            JSON.stringify({ result: { error_code: -1, error_message: 'RequestFail' } }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            result: { error_code: 0 },
            jewel_data: JSON.stringify([
              {
                socket_id: 'PassiveJewel_18',
                socket_name: '珠宝插槽18',
                jewel: {
                  id: 'jewel_conq_001',
                  display_name: '苍白王谕',
                  name: '宝钻',
                  rarity: 3,
                  mod_descriptions: [{ type: 0, values: ['获得等同于13%伤害的额外混沌伤害'] }],
                },
              },
            ]),
          }),
          { status: 200 },
        );
      }
      if (url.includes('/GetRoleProfile')) {
        callOrder.push('GetRoleProfile');
        return new Response(JSON.stringify({ result: { error_code: 0 }, skills: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: { error_code: 0 } }), { status: 200 });
    };

    const build = await fetchWeGamePoe2Build(shareCode, undefined, {
      fetchImpl: mockFetch,
      retryDelaysMs: [5, 10, 15],
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(jewelAttempts).toBe(3);
    expect(sleeps).toEqual([5, 10]);
    expect(jewelsOverlapSkills).toBe(false);
    expect(callOrder.indexOf('GetSkills')).toBeLessThan(callOrder.indexOf('GetJewels#1'));
    expect(callOrder.indexOf('GetJewels#3')).toBeLessThan(callOrder.indexOf('GetRoleProfile'));
    const socketedId = build.tree.socketedJewels?.[26196];
    expect(socketedId).toBeDefined();
    expect(build.items[socketedId!]?.name).toBe("Pale Sovereign's Demand");
    expect(build.items[socketedId!]?.explicits).toContain('Gain 13% of Damage as Extra Chaos Damage');
  });

  it('automatically retries transient WG_COMM_ERR_SEND on GetTalentTree and keeps max concurrency <= 2', async () => {
    const shareCode = 'SyntheticRetryCode1234567890_AB';
    let talentTreeAttempts = 0;
    let inFlight = 0;
    let peakInFlight = 0;
    const sleeps: number[] = [];

    const mockFetch: typeof fetch = async (input) => {
      inFlight++;
      if (inFlight > peakInFlight) peakInFlight = inFlight;
      await Promise.resolve();
      const url = decodeURIComponent(String(input));
      try {
        if (url.includes('/GetRoleInfo')) {
          return new Response(
            JSON.stringify({
              result: { error_code: 0, error_message: 'success' },
              role: { role_id: '42', name: 'RetryHero', level: 92, class_name: 'Invoker' },
            }),
            { status: 200 },
          );
        }
        if (url.includes('/GetTalentTree')) {
          talentTreeAttempts++;
          if (talentTreeAttempts <= 2) {
            return new Response(
              JSON.stringify({
                result: { error_code: -1001, error_message: 'WG_COMM_ERR_SEND' },
              }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({
              result: { error_code: 0, error_message: 'success' },
              talent_tree: { hashes: [1001, 1002] },
            }),
            { status: 200 },
          );
        }
        if (url.includes('/GetEquipments')) {
          return new Response(JSON.stringify({ result: { error_code: 0 }, equipments: [] }), { status: 200 });
        }
        if (url.includes('/GetSkills')) {
          return new Response(JSON.stringify({ result: { error_code: 0 }, skills: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ result: { error_code: 0 } }), { status: 200 });
      } finally {
        inFlight--;
      }
    };

    const build = await fetchWeGamePoe2Build(
      `https://www.wegame.com.cn/helper/poe2/#/share/${shareCode}`,
      'https://example.test/api/proxy',
      {
        fetchImpl: mockFetch,
        retryDelaysMs: [10, 20, 30],
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      },
    );

    expect(build.name).toContain('RetryHero');
    expect(talentTreeAttempts).toBe(3);
    expect(sleeps).toEqual([10, 20]);
    expect(peakInFlight).toBeLessThanOrEqual(2);
  });

  it('surfaces clear Chinese guidance when WG_COMM_ERR_SEND persists across all retries', async () => {
    const shareCode = 'SyntheticFailCode1234567890_XYZ';
    let attempts = 0;

    const mockFetch: typeof fetch = async (input) => {
      const url = decodeURIComponent(String(input));
      if (url.includes('/GetRoleInfo')) {
        return new Response(
          JSON.stringify({
            result: { error_code: 0 },
            role: { role_id: '99', name: 'FailHero', level: 90, class_name: 'Titan' },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/GetTalentTree')) {
        attempts++;
        return new Response(
          JSON.stringify({ result: { error_code: -1001, error_message: 'WG_COMM_ERR_SEND' } }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ result: { error_code: 0 }, equipments: [], skills: [] }), {
        status: 200,
      });
    };

    let caught: unknown;
    try {
      await fetchWeGamePoe2Build(shareCode, undefined, {
        fetchImpl: mockFetch,
        retryDelaysMs: [1, 2],
        sleep: async () => {},
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(RemoteBuildFetchError);
    expect(caught).toMatchObject({
      code: 'WEGAME_RATE_LIMITED',
      endpoint: 'GetTalentTree',
      attempts: 3,
      detail: 'WG_COMM_ERR_SEND',
    });
    expect((caught as Error).message).toMatch(/WG_COMM_ERR_SEND.*retried 3 times/i);
    expect((caught as Error).message).not.toMatch(/[\u4e00-\u9fff]/);
    expect(attempts).toBe(3);

    await expect(fetchWeGamePoe2Build('https://example.test/invalid')).rejects.toMatchObject({
      name: 'RemoteBuildFetchError',
      code: 'WEGAME_INVALID_LINK',
    });

    const emptyRoleFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ result: { error_code: 0 }, role: {} }), { status: 200 });
    await expect(
      fetchWeGamePoe2Build(shareCode, undefined, {
        fetchImpl: emptyRoleFetch,
        retryDelaysMs: [],
      }),
    ).rejects.toMatchObject({
      name: 'RemoteBuildFetchError',
      code: 'WEGAME_EMPTY_ROLE',
    });
  });

  it('preserves jewel corruptedMods and implicitMods without duplicating mirrored mod_descriptions', () => {
    const build = parseWeGamePoe2Build({
      jewels: {
        jewel_data: [
          {
            jewel: {
              id: 'jewelcorrupt01',
              name: 'Ruby',
              display_name: 'Example Jewel',
              rarity: 1,
              corruptedMods: ['+1% to all Elemental Resistances'],
              implicitMods: ['+10 to maximum Life', 'Corrupted'],
              mod_descriptions: [
                { type: 0, values: ['+1% to all Elemental Resistances', '12% increased Fire Damage', 'Corrupted', '已腐化'] },
              ],
            },
          },
        ],
      },
    });
    const jewel = Object.values(build.items).find((item) => item.name === 'Example Jewel');
    expect(jewel).toBeDefined();
    expect(jewel?.corrupted).toBe(true);
    expect(jewel?.implicits).toEqual(['+1% to all Elemental Resistances', '+10 to maximum Life']);
    expect(jewel?.explicits).toEqual(['12% increased Fire Damage']);
  });
});

describe('main skill selection on character import (#42)', () => {
  const mainGem = (build: Build) => build.skills.find(group => group.id === build.mainSkillGroupId)?.gems[0]?.gemId;
  const supports = ['Brutality II', 'Close Combat I', 'Heft', 'Rapid Attacks I'].map(baseType => ({ baseType, support: true }));
  const cannibalism = { baseType: 'Cannibalism II', support: true };

  it('selects a five-link attack for Master at Arms even when the panel ranks Blood of the Arena first', () => {
    const { build, skippedGems } = parseWeGamePoe2BuildWithDiagnostics({
      roleInfo: { role: { class_name: 'Master at Arms', level: 95 } },
      roleProfile: { skills: [{ name: 'blood_of_the_arena', total_dps: 100 }] },
      skills: { skills: [
        { inventoryId: 'AscendancySkills', baseType: 'Blood of the Arena', socketedItems: [cannibalism] },
        { baseType: 'Berserk' },
        { baseType: 'War Banner' },
        { baseType: 'Engage', socketedItems: supports },
        { baseType: 'Eviscerate', socketedItems: supports },
      ] },
    });
    expect(skippedGems).toEqual([]);
    expect(build).toMatchObject({ classId: 'Duelist', ascendancyId: 'Master at Arms' });
    expect(build.skills.map(group => group.gems.length)).toEqual([2, 1, 1, 5, 5]);
    expect(build.skills[0]!.gems[1]!.gemId).toBe('poe2_cannibalismsupporttwo');
    expect(['poe2_engage', 'poe2_eviscerate']).toContain(mainGem(build));
  });

  it.each([
    ['Blood of the Arena', 'Eviscerate', 'poe2_eviscerate'],
    ['Sanguine Revelry', 'Engage', 'poe2_engage'],
    ['Wind Dancer', 'Cyclone', 'poe2_cyclone'],
    ['Herald of Ash', 'Gas Grenade', 'poe2_toxicgrenade'],
    ['Withering Presence', 'Spark', 'poe2_spark'],
    ['Blasphemy', 'Skeletal Arsonist', 'poe2_skeletalarsonist'],
    ['Berserk', 'Raging Spirits', 'poe2_ragingspirits'],
    ['Sanguine Revelry', 'Summon Spectre', 'poe2_summonspectre'],
    ['War Banner', 'Spark', 'poe2_spark'],
  ])('ranks supported %s below %s in WeGame, OAuth and socketed profile groups', (buff, skill, expected) => {
    const skills = [{ baseType: buff, socketedItems: [cannibalism] }, { baseType: skill }];
    const wegame = parseWeGamePoe2Build({ skills: { skills } });
    const oauth = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { character: { skills } } });
    const profile = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { items: [
      { inventoryId: 'Helm', baseType: 'Chain Tiara', socketedItems: [{ baseType: buff }, cannibalism] },
      { inventoryId: 'BodyArmour', baseType: 'Simple Robe', socketedItems: [{ baseType: skill }] },
    ] } });
    for (const build of [wegame, oauth, profile]) {
      expect(build.skills.map(group => group.gems.length)).toEqual([2, 1]);
      expect(mainGem(build)).toBe(expected);
    }
  });

  it('keeps an offensive skill ahead of a supported defensive skill with panel DPS', () => {
    const build = parseWeGamePoe2Build({
      roleProfile: { skills: [{ name: 'parry', total_dps: 100 }] },
      skills: { skills: [{ baseType: 'Parry', socketedItems: supports }, { baseType: 'Spark' }] },
    });
    expect(mainGem(build)).toBe('poe2_spark');
  });

  it('selects the damage gem when a profile item contains both a buff and an attack', () => {
    const build = parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { items: [{
      inventoryId: 'BodyArmour', baseType: 'Simple Robe',
      socketedItems: [{ baseType: 'Blood of the Arena' }, cannibalism, { baseType: 'Eviscerate' }],
    }] } });
    expect(build.skills[0]?.gems.map(gem => gem.gemId)).toEqual([
      'poe2_bloodofthearena', 'poe2_cannibalismsupporttwo', 'poe2_eviscerate',
    ]);
    expect(build.skills[0]?.mainActiveSkillIndex).toBe(2);
  });

  it.each([1, 3])('prefers a damage skill usable in Spirit-selected weapon set %i', set => {
    const build = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Weapon', baseType: 'Attuned Wand', grantedSkills: [{ values: [['Level 18 Spark', 0]] }] },
        { inventoryId: 'Weapon3', baseType: 'Hardwood Spear', grantedSkills: [{ values: [['Level 18 Spear Throw', 0]] }] },
        { inventoryId: 'Offhand3', baseType: 'Sceptre', properties: [{ name: 'Spirit', values: [['100', 0]] }] },
      ] },
      roleProfile: { skills: [{ name: set === 1 ? 'spear_throw' : 'spark', total_dps: 100 }] },
      skills: { skills: [
        { baseType: 'Spear Throw' }, { baseType: 'Spark' },
        { baseType: 'Archmage', inventoryId: 'SkillSlots',
          properties: [{ name: 'Reservation', values: [[set === 1 ? '50 Spirit' : '150 Spirit', 0]] }] },
      ] },
    });
    expect(build.activeWeaponSet).toBe(set);
    expect(build.skills.map(group => group.weaponSets)).toEqual([[3], [1], [1, 2, 3]]);
    expect(mainGem(build)).toBe(set === 1 ? 'poe2_spark' : 'poe2_playerdefaultspearthrow');
  });
});

describe('WeGame Enduring Legacy item grants', () => {
  const banners = [
    { baseType: '抗争战旗', support: false },
    { baseType: '战旗', support: false },
    { baseType: '恐怖战旗', support: false },
  ];
  const bannerSupports = [
    { baseType: 'Expanse', support: true },
    { baseType: "Uhtred's Omen", support: true },
  ];

  it.each([
    { spiritOnFirstSet: 79, activeSet: 2, grantLine: 'Grants Skill: Level 19 Enduring Legacy' },
    { spiritOnFirstSet: 80, activeSet: 1, grantLine: '赋予技能：19 级 [EnduringLegacy|不灭传承]', reportedReservation: '0 Spirit' },
  ])('attributes legacy Banners and selects set $activeSet with a 180 Spirit reservation', ({ spiritOnFirstSet, activeSet, grantLine, reportedReservation }) => {
    const legacyProperties: WeGameProperty[] = [{ name: '等级', values: [['19', 0]] }];
    if (reportedReservation) legacyProperties.push({ name: 'Reservation', values: [[reportedReservation, 0]] });
    const build = parseWeGamePoe2Build({
      equipments: { equipments: [
        { id: 'formation', inventoryId: 'BodyArmour', name: '不落阵型', baseType: 'Lamellar Mail',
          frameType: 3, implicitMods: [grantLine] },
        { id: 'first-sceptre', inventoryId: 'Offhand', baseType: 'Stoic Sceptre',
          properties: [{ name: 'Spirit', values: [[String(spiritOnFirstSet), 0]] }] },
        { id: 'aura-sceptre', inventoryId: 'Offhand2', baseType: 'Shrine Sceptre',
          properties: [{ name: 'Spirit', values: [['120', 0]] }],
          explicitMods: [{ description: '赋予技能: 19 级 刹那' }] },
      ] },
      skills: { skills: [
        { baseType: '不灭传承', inventoryId: null,
          properties: legacyProperties,
          socketedItems: [...banners, ...bannerSupports] },
        { baseType: '刹那', inventoryId: null, properties: [{ name: '等级', values: [['19', 0]] }] },
        { baseType: '抗争战旗', inventoryId: 'SkillSlots', properties: [{ name: 'Reservation', values: [['0 Spirit', 0]] }] },
      ] },
    });

    const bodyId = build.equipped['Body Armour']!;
    const sceptreId = build.equipped['Weapon 2 Swap']!;
    const [legacy, transience, standalone] = build.skills;
    const body = build.items[bodyId]!;
    expect(body.name).toBe('The Fallen Formation');
    expect(body.grantedSkills).toContainEqual({ name: 'Enduring Legacy', level: 19 });
    expect(legacy).toMatchObject({ slot: 'Body Armour', sourceItemId: bodyId,
      source: `Item:${bodyId}:${body.name}, Body Armour`, weaponSets: [1, 2, 3] });
    expect(legacy?.gems[0]).toMatchObject({ gemId: 'poe2_enduringlegacy', level: 19, fromItem: true });
    expect(legacy?.gems[0]?.spiritReservationOverride).toBeUndefined();
    expect(legacy?.gems.slice(1).map(gem => gem.gemId)).toEqual([
      'poe2_defiancebanner', 'poe2_warbanner', 'poe2_dreadbanner', 'poe2_expansesupport', 'poe2_uhtredomensupport',
    ]);
    expect(transience).toMatchObject({ slot: 'Weapon 2 Swap', sourceItemId: sceptreId, weaponSets: [2] });
    expect(transience?.gems[0]).toMatchObject({ gemId: 'poe2_transience', fromItem: true });
    expect(transience?.gems[0]?.spiritReservationOverride).toBeUndefined();
    // TransiencePlayer is a Sceptre grant with no base Spirit cost.
    expect(getGemById('poe2', 'poe2_transience')?.spiritReservation).toBe(0);
    expect(standalone?.gems[0]?.gemId).toBe('poe2_defiancebanner');
    expect(build.activeWeaponSet).toBe(activeSet);
    expect(build.config.rawInputs?.bannerPlanted).toBeUndefined();

    const xml = buildToPobXml(build);
    expect(xml).not.toContain('name="bannerPlanted"');
    expect(xml).toMatch(/source="Item:\d+:The Fallen Formation, Lamellar Mail"/);
    const restored = xmlToBuild(xml);
    const [restoredLegacy, restoredTransience, restoredStandalone] = restored.skills;
    expect(restoredLegacy).toMatchObject({ slot: 'Body Armour', sourceItemId: restored.equipped['Body Armour'],
      source: `Item:Body Armour:${body.name}` });
    expect(restoredLegacy?.gems[0]).toMatchObject({ gemId: 'poe2_enduringlegacy', fromItem: true });
    expect(restoredTransience).toMatchObject({ slot: 'Weapon 2 Swap', sourceItemId: restored.equipped['Weapon 2 Swap'],
      source: expect.stringMatching(/^Item:Weapon 2 Swap:/), gems: [{ fromItem: true }] });
    expect(restoredStandalone?.gems[0]?.gemId).toBe('poe2_defiancebanner');
    expect(restored.config.rawInputs?.bannerPlanted).toBeUndefined();
  });

  it.each([
    [banners[0]!],
    [{ baseType: 'Enduring Legacy', socketedItems: bannerSupports }, banners[0]!],
  ])('does not plant Banners outside an Enduring Legacy group', (...rawSkills) => {
    const build = parseWeGamePoe2Build({ skills: { skills: rawSkills } });
    expect(build.config.rawInputs?.bannerPlanted).toBeUndefined();
    expect(buildToPobXml(build)).not.toContain('name="bannerPlanted"');
  });

  it('keeps both item sources alongside a separately socketed copy', () => {
    const build = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Helm', baseType: 'Iron Hat', implicitMods: ['Grants Skill: Level 12 Transience'] },
        { inventoryId: 'Offhand', baseType: 'Shrine Sceptre', implicitMods: ['Grants Skill: Level 12 Transience'] },
      ] },
      skills: { skills: [
        { baseType: 'Transience', inventoryId: 'SkillSlots' },
        { baseType: 'Transience', inventoryId: null },
      ] },
    });
    const [socketed, ...granted] = build.skills;
    expect(socketed?.gems[0]?.fromItem).toBeUndefined();
    expect(granted).toMatchObject([
      { slot: 'Helmet', weaponSets: [1, 2, 3], gems: [{ fromItem: true }] },
      { slot: 'Weapon 2', weaponSets: [1], gems: [{ fromItem: true }] },
    ]);
  });

  it.each([
    ['Blasphemy', 'poe2_blasphemy'],
    ['Skeletal Warrior', 'poe2_skeletalwarrior'],
    ['Summon Spectre', 'poe2_summonspectre'],
    ['Tamed Companion', 'poe2_summonbeast'],
  ])('lets %s calculate its own Spirit reservation when granted by an item', (skill, gemId) => {
    const build = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Offhand', baseType: 'Stoic Sceptre', implicitMods: [`Grants Skill: Level 19 ${skill}`] },
      ] },
      skills: { skills: [{ baseType: skill, properties: [{ name: 'Reservation', values: [['0 Spirit', 0]] }] }] },
    });
    const gem = build.skills[0]?.gems[0];
    expect(gem).toMatchObject({ gemId, fromItem: true });
    expect(gem?.spiritReservationOverride).toBeUndefined();
  });
});

describe('Weapon Set III character import', () => {
  let calculateBuild: (build: Build) => CalcOutput;
  beforeAll(async () => {
    // Exercise the reservation and aura calculations without a codec dependency on calc.
    ({ calculateBuild } = await vi.importActual<{ calculateBuild: typeof calculateBuild }>('@webpob/calc'));
  });
  const levelProperty = (level: number): WeGameProperty => ({ name: 'Level', values: [[String(level), 0]] });

  it.each([
    { spirit1: 0, spirit2: 0, spirit3: 115, reservation: 150, active: 3 },
    { spirit1: 0, spirit2: 130, spirit3: 115, reservation: 150, active: 2 },
    { spirit1: 0, spirit2: 0, spirit3: 115, reservation: 50, active: 1 },
  ])('keeps Set III Spirit isolated and selects set $active', ({ spirit1, spirit2, spirit3, reservation, active }) => {
    const build = parseWeGamePoe2Build({
      talentTree: { talent_tree: { specialisations: { set3: [4367, 26294] } } },
      equipments: { equipments: [
        { id: 'ws1', inventoryId: 'Offhand', baseType: 'Sceptre', properties: [{ name: 'Spirit', values: [[String(spirit1), 0]] }] },
        { id: 'ws2', inventoryId: 'Offhand2', baseType: 'Sceptre', properties: [{ name: 'Spirit', values: [[String(spirit2), 0]] }] },
        { id: 'ws3', inventoryId: 'Offhand3', baseType: 'Sceptre', properties: [{ name: 'Spirit', values: [[String(spirit3), 0]] }] },
        { id: 'third-weapon', inventoryId: 'Weapon3', baseType: 'Attuned Wand' },
      ] },
      skills: { skills: [{ inventoryId: 'SkillSlots', baseType: 'Archmage',
        properties: [{ name: '保留', values: [[`${reservation} [Spirit|精魂]`, 0]] }] }] },
    });
    expect(build.activeWeaponSet).toBe(active);
    expect(build.tree.weaponSet3NodeIds).toEqual([4367, 26294]);
    expect(build.equipped['Weapon 1 Set 3']).toBeDefined();
    expect(build.equipped['Weapon 2 Set 3']).toBeDefined();
    expect(build.equipped['Weapon 1']).toBeUndefined();
    expect(build.skills[0]?.weaponSets).toEqual([1, 2, 3]);
    const restored = xmlToBuild(buildToPobXml(build));
    expect(restored.activeWeaponSet).toBe(active);
    expect(restored.tree.weaponSet3NodeIds).toEqual([4367, 26294]);
    expect(restored.items[restored.equipped['Weapon 1 Set 3']!]!.baseName).toBe('Attuned Wand');
  });

  it.each([[3], [1, 3], [2, 3], [1, 2, 3]])('restricts item-granted skills to their owning sets %j', (...sets) => {
    const build = parseWeGamePoe2Build({
      equipments: { equipments: sets.map(set => ({
        id: `staff-${set}`, inventoryId: set === 1 ? 'Weapon' : `Weapon${set}`, baseType: '鸣谐长杖',
        grantedSkills: [{ name: '获得技能', values: [[set === 3 ? '等级18威能法印' : '等级 18 威能法印', 25]] }],
      })) },
      skills: { skills: [
        { inventoryId: null, baseType: '威能法印' },
        { inventoryId: 'SkillSlots', baseType: 'Spark' },
      ] },
    });
    const grants = build.skills.filter(group => group.gems[0]?.gemId === 'poe2_sigilofpower');
    const mainSlots = ['Weapon 1', 'Weapon 1 Swap', 'Weapon 1 Set 3'];
    expect(grants).toMatchObject(sets.map(set => ({
      weaponSets: [set], slot: mainSlots[set - 1], gems: [{ fromItem: true, level: 18 }],
    })));
    expect(build.skills.find(group => group.gems[0]?.gemId === 'poe2_spark')?.weaponSets).toEqual([1, 2, 3]);
  });

  it.each([[90, 1], [91, 2]])('keeps Transience and Clarity in both sets with %i other Spirit reserved', (otherSpirit, activeSet) => {
    const build = parseWeGamePoe2Build({
      equipments: { equipments: [
        { id: 'sands-1', inventoryId: 'Offhand', name: 'The Sands of Time', baseType: 'Hourglass Focus',
          frameType: 3, implicitMods: ['Grants Skill: Level 19 Transience'] },
        { id: 'sands-2', inventoryId: 'Offhand2', name: 'The Sands of Time', baseType: 'Hourglass Focus',
          frameType: 3, implicitMods: ['Grants Skill: Level 18 Transience'], explicitMods: ['+25 to Spirit'] },
      ] },
      skills: { skills: [
        { inventoryId: null, baseType: '刹那', properties: [{ name: '等级', values: [['19', 0]] }],
          socketedItems: [{ baseType: '清晰', support: true }] },
        { inventoryId: 'SkillSlots', baseType: 'Fireball' },
        { inventoryId: 'SkillSlots', baseType: 'Archmage',
          properties: [{ name: 'Reservation', values: [[`${otherSpirit} Spirit`, 0]] }] },
      ] },
    });
    const xml = buildToPobXml(build);
    const restored = xmlToBuild(xml);
    const slots = ['Weapon 2', 'Weapon 2 Swap'] as const;
    for (const version of [build, restored]) {
      expect(version.activeWeaponSet).toBe(activeSet);
      expect(version.skills.find(group => group.id === version.mainSkillGroupId)?.gems[0]?.gemId).toBe('poe2_fireball');
      const groups = version.skills.filter(group => group.gems[0]?.gemId === 'poe2_transience');
      expect(groups).toHaveLength(2);
      expect(new Set(groups.map(group => group.id)).size).toBe(2);
      expect(new Set(groups.flatMap(group => group.gems.map(gem => gem.instanceId))).size).toBe(4);
      for (const [set, slot] of [[1, slots[0]], [2, slots[1]]] as const) {
        const activeGroups = groups.filter(group => group.enabled && group.weaponSets?.includes(set) &&
          isSlotActiveForWeaponSet(group.slot, set));
        const itemId = version.equipped[slot];
        expect(activeGroups).toMatchObject([{
          slot, weaponSets: [set], sourceItemId: itemId,
          gems: [
            { gemId: 'poe2_transience', fromItem: true, level: set === 1 ? 19 : 18 },
            { gemId: 'poe2_claritysupport', enabled: true },
          ],
        }]);
        if (version === build) expect(activeGroups[0]?.source).toBe(`Item:${itemId}:The Sands of Time, ${slot}`);
        const { defence } = calculateBuild({ ...version, activeWeaponSet: set });
        expect(defence.spiritReservations?.filter(entry => entry.gemId === 'poe2_transience' && entry.activeInWeaponSet))
          .toMatchObject([{ reserved: 10 }]);
      }
    }
    for (const slot of slots) expect(xml).toMatch(new RegExp(`<Skill\\b[^>]*slot="${slot}"`));
  });

  it.each([
    { mainLevel: 19, swapLevel: 19, explicitClarity: false, explicitVitality: false },
    { mainLevel: 19, swapLevel: 18, explicitClarity: true, explicitVitality: true },
    { mainLevel: 19, swapLevel: 18, explicitClarity: true, explicitVitality: false },
    { mainLevel: 20, swapLevel: 18, explicitClarity: true, explicitVitality: false },
  ])('assigns level $mainLevel/$swapLevel Transience grants (explicit Clarity: $explicitClarity, Vitality: $explicitVitality)', ({
    mainLevel, swapLevel, explicitClarity, explicitVitality,
  }) => {
    const clarity = { baseType: 'Transience', properties: explicitClarity ? [levelProperty(mainLevel)] : undefined,
      socketedItems: [{ baseType: 'Clarity', support: true }] };
    const vitality = { baseType: 'Transience', properties: explicitVitality ? [levelProperty(swapLevel)] : undefined,
      socketedItems: [{ baseType: 'Vitality', support: true }] };
    const build = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Offhand', name: 'The Sands of Time', baseType: 'Chronal Sceptre', frameType: 3,
          implicitMods: [`Grants Skill: Level ${mainLevel} Transience`] },
        { inventoryId: 'Offhand2', name: 'The Sands of Time', baseType: 'Chronal Sceptre', frameType: 3,
          implicitMods: [`Grants Skill: Level ${swapLevel} Transience`] },
      ] },
      skills: { skills: [
        ...(explicitClarity ? [vitality, clarity] : [clarity, vitality]),
        { inventoryId: 'SkillSlots', baseType: 'Fireball' },
      ] },
    });
    for (const version of [build, xmlToBuild(buildToPobXml(build))]) {
      const groups = version.skills.filter(group => group.gems[0]?.gemId === 'poe2_transience');
      expect(groups).toHaveLength(2);
      for (const [set, slot, support, reserved] of [
        [1, 'Weapon 2', 'poe2_claritysupport', 10], [2, 'Weapon 2 Swap', 'poe2_vitalitysupport', 20],
      ] as const) {
        expect(groups.find(group => group.slot === slot)).toMatchObject({
          weaponSets: [set], sourceItemId: version.equipped[slot],
          gems: [{ fromItem: true, level: set === 1 ? mainLevel : swapLevel }, { gemId: support }],
        });
        const { defence } = calculateBuild({ ...version, activeWeaponSet: set });
        expect(defence.spiritReserved).toBe(reserved);
      }
    }
  });

  it.each([
    { levels: [20, 18, 19], omittedBareRow: false, reservations: [0, 0, 20] },
    { levels: [19, 19, 19], omittedBareRow: false, reservations: [0, 0, 20] },
    { levels: [20, 18, 19], omittedBareRow: true, reservations: [10, 20, 0] },
  ])('keeps three Transience grants at levels $levels (omitted bare row: $omittedBareRow)', ({
    levels, omittedBareRow, reservations,
  }) => {
    const build = parseWeGamePoe2Build({
      equipments: { equipments: ['Offhand', 'Offhand2', 'Offhand3'].map((inventoryId, index) => ({
        inventoryId, name: 'The Sands of Time', baseType: 'Hourglass Focus', frameType: 3,
        implicitMods: [`Grants Skill: Level ${levels[index]} Transience`],
      })) },
      skills: { skills: [
        { baseType: 'Transience', properties: [levelProperty(levels[0]!)],
          socketedItems: omittedBareRow ? [{ baseType: 'Clarity', support: true }] : [] },
        { baseType: 'Transience', properties: [levelProperty(levels[1]!)],
          socketedItems: omittedBareRow ? [{ baseType: 'Vitality', support: true }] : [] },
        ...(omittedBareRow ? [] : [{ baseType: 'Transience', socketedItems: [{ baseType: 'Vitality', support: true }] }]),
        { inventoryId: 'SkillSlots', baseType: 'Fireball' },
      ] },
    });
    const supports = omittedBareRow
      ? ['poe2_claritysupport', 'poe2_vitalitysupport', undefined]
      : [undefined, undefined, 'poe2_vitalitysupport'];
    for (const version of [build, xmlToBuild(buildToPobXml(build))]) {
      const groups = version.skills.filter(group => group.gems[0]?.gemId === 'poe2_transience');
      expect(groups).toHaveLength(3);
      for (const [set, slot] of [[1, 'Weapon 2'], [2, 'Weapon 2 Swap'], [3, 'Weapon 2 Set 3']] as const) {
        const support = supports[set - 1];
        const group = groups.find(group => group.slot === slot);
        expect(group).toMatchObject({
          source: expect.stringContaining('The Sands of Time'), sourceItemId: version.equipped[slot], weaponSets: [set],
          gems: [{ level: levels[set - 1], quality: 0, enabled: true, fromItem: true },
            ...(support ? [{ gemId: support, enabled: true }] : [])],
        });
        const { defence } = calculateBuild({ ...version, activeWeaponSet: set });
        expect(defence.spiritReservations?.find(entry => entry.groupId === group?.id))
          .toMatchObject({ activeInWeaponSet: true, reserved: reservations[set - 1] });
        expect(defence.spiritReserved).toBe(reservations[set - 1]);
      }
    }
  });

  it('drops a redundant bare item-grant row when a linked row already claims a single equipped grant', () => {
    const build = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Offhand', name: 'The Sands of Time', baseType: 'Hourglass Focus', frameType: 3,
          implicitMods: ['Grants Skill: Level 19 Transience'] },
      ] },
      skills: { skills: [
        { baseType: 'Transience', properties: [levelProperty(19)], socketedItems: [] },
        { baseType: 'Transience', properties: [levelProperty(19)],
          socketedItems: [{ baseType: 'Vitality', support: true }] },
        { inventoryId: 'SkillSlots', baseType: 'Fireball' },
      ] },
    });
    const groups = build.skills.filter(group => group.gems[0]?.gemId === 'poe2_transience');
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      slot: 'Weapon 2', weaponSets: [1],
      gems: [{ gemId: 'poe2_transience', level: 19, fromItem: true }, { gemId: 'poe2_vitalitysupport' }],
    });
    expect(calculateBuild(build).defence.spiritReserved).toBe(20);
  });

  it.each([
    { label: 'bare-first', indices: [0, 2] },
    { label: 'linked-first', indices: [2, 0] },
    { label: 'surplus-bare-20-before-bare-18', indices: [0, 1, 2] },
    { label: 'bare-18-before-surplus-bare-20', indices: [1, 0, 2] },
  ])('prioritizes explicit linked Level 20 Transience over redundant bare Level 20 ($label)', ({ indices }) => {
    const candidates = [
      { baseType: 'Transience', properties: [levelProperty(20)], socketedItems: [] },
      { baseType: 'Transience', properties: [levelProperty(18)], socketedItems: [] },
      { baseType: 'Transience', properties: [levelProperty(20)], socketedItems: [{ baseType: 'Vitality', support: true }] },
    ];
    const build = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Offhand', name: 'The Sands of Time', baseType: 'Hourglass Focus', frameType: 3,
          implicitMods: ['Grants Skill: Level 20 Transience'] },
        { inventoryId: 'Offhand2', name: 'The Sands of Time', baseType: 'Hourglass Focus', frameType: 3,
          implicitMods: ['Grants Skill: Level 18 Transience'] },
      ] },
      skills: { skills: [...indices.map(i => candidates[i]!), { inventoryId: 'SkillSlots', baseType: 'Fireball' }] },
    });
    for (const version of [build, xmlToBuild(buildToPobXml(build))]) {
      const groups = version.skills.filter(group => group.gems[0]?.gemId === 'poe2_transience');
      expect(groups).toHaveLength(2);
      expect(groups.find(group => group.slot === 'Weapon 2')).toMatchObject({
        weaponSets: [1],
        gems: [{ gemId: 'poe2_transience', level: 20, fromItem: true }, { gemId: 'poe2_vitalitysupport' }],
      });
      expect(groups.find(group => group.slot === 'Weapon 2 Swap')).toMatchObject({
        weaponSets: [2],
        gems: [{ gemId: 'poe2_transience', level: 18, fromItem: true }],
      });
      expect(calculateBuild({ ...version, activeWeaponSet: 1 }).defence.spiritReserved).toBe(20);
      expect(calculateBuild({ ...version, activeWeaponSet: 2 }).defence.spiritReserved).toBe(0);
    }
  });

  it.each([
    { firstInv: 'Offhand', secondInv: 'Offhand2', explicitBare: true },
    { firstInv: 'Offhand2', secondInv: 'Offhand', explicitBare: true },
    { firstInv: 'Offhand2', secondInv: 'Offhand', explicitBare: false },
  ] as const)('orders equal-level item grants by canonical weapon-set slot order ($firstInv before $secondInv, explicit bare: $explicitBare)', ({
    firstInv, secondInv, explicitBare,
  }) => {
    const build = parseWeGamePoe2Build({
      equipments: { equipments: [firstInv, secondInv].map(inventoryId => ({
        inventoryId, name: 'The Sands of Time', baseType: 'Hourglass Focus', frameType: 3,
        implicitMods: ['Grants Skill: Level 19 Transience'],
      })) },
      skills: { skills: [
        { baseType: 'Transience', ...(explicitBare ? { properties: [levelProperty(19)] } : {}), socketedItems: [] },
        { baseType: 'Transience', properties: [levelProperty(19)],
          socketedItems: [{ baseType: 'Vitality', support: true }] },
        { inventoryId: 'SkillSlots', baseType: 'Fireball' },
      ] },
    });
    for (const version of [build, xmlToBuild(buildToPobXml(build))]) {
      const groups = version.skills.filter(group => group.gems[0]?.gemId === 'poe2_transience');
      expect(groups).toHaveLength(2);
      expect(groups.find(group => group.slot === 'Weapon 2')).toMatchObject({
        weaponSets: [1],
        gems: [{ gemId: 'poe2_transience', level: 19, fromItem: true }],
      });
      expect(groups.find(group => group.slot === 'Weapon 2 Swap')).toMatchObject({
        weaponSets: [2],
        gems: [{ gemId: 'poe2_transience', level: 19, fromItem: true }, { gemId: 'poe2_vitalitysupport' }],
      });
      expect(calculateBuild({ ...version, activeWeaponSet: 1 }).defence.spiritReserved).toBe(0);
      expect(calculateBuild({ ...version, activeWeaponSet: 2 }).defence.spiritReserved).toBe(20);
      expect(calculateBuild({ ...version, activeWeaponSet: 3 }).defence.spiritReserved).toBe(0);
    }
  });

  it('preserves canonical slot order across three sets, shared/swap, and rings when unlevelled bare rows precede explicit equal-level linked rows', () => {
    // 1. Three reversed sceptre sets [Offhand3 (18), Offhand2 (19), Offhand (19)] -> [0, 20, 0] Spirit
    const threeSetBuild = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Offhand3', name: 'The Sands of Time', baseType: 'Hourglass Focus', frameType: 3, implicitMods: ['Grants Skill: Level 18 Transience'] },
        { inventoryId: 'Offhand2', name: 'The Sands of Time', baseType: 'Hourglass Focus', frameType: 3, implicitMods: ['Grants Skill: Level 19 Transience'] },
        { inventoryId: 'Offhand', name: 'The Sands of Time', baseType: 'Hourglass Focus', frameType: 3, implicitMods: ['Grants Skill: Level 19 Transience'] },
      ] },
      skills: { skills: [
        { baseType: 'Transience', socketedItems: [] },
        { baseType: 'Transience', properties: [levelProperty(19)], socketedItems: [{ baseType: 'Vitality', support: true }] },
        { baseType: 'Transience', properties: [levelProperty(18)], socketedItems: [] },
        { inventoryId: 'SkillSlots', baseType: 'Fireball' },
      ] },
    });
    for (const version of [threeSetBuild, xmlToBuild(buildToPobXml(threeSetBuild))]) {
      expect([1, 2, 3].map(set => calculateBuild({ ...version, activeWeaponSet: set as 1 | 2 | 3 }).defence.spiritReserved))
        .toEqual([0, 20, 0]);
    }

    // 2. Shared Helmet + Swap Offhand2 listed in reverse [Offhand2, Helm] -> [0, 20, 0] Spirit
    const sharedSwapBuild = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Offhand2', name: 'The Sands of Time', baseType: 'Hourglass Focus', frameType: 3, implicitMods: ['Grants Skill: Level 19 Transience'] },
        { inventoryId: 'Helm', baseType: 'Iron Hat', implicitMods: ['Grants Skill: Level 19 Transience'] },
      ] },
      skills: { skills: [
        { baseType: 'Transience', socketedItems: [] },
        { baseType: 'Transience', properties: [levelProperty(19)], socketedItems: [{ baseType: 'Vitality', support: true }] },
        { inventoryId: 'SkillSlots', baseType: 'Fireball' },
      ] },
    });
    for (const version of [sharedSwapBuild, xmlToBuild(buildToPobXml(sharedSwapBuild))]) {
      expect([1, 2, 3].map(set => calculateBuild({ ...version, activeWeaponSet: set as 1 | 2 | 3 }).defence.spiritReserved))
        .toEqual([0, 20, 0]);
    }

    // 3. Reversed Rings [Ring2, Ring] -> Ring 1 bare, Ring 2 Vitality
    const ringBuild = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Ring2', baseType: 'Iron Ring', implicitMods: ['Grants Skill: Level 19 Transience'] },
        { inventoryId: 'Ring', baseType: 'Iron Ring', implicitMods: ['Grants Skill: Level 19 Transience'] },
      ] },
      skills: { skills: [
        { baseType: 'Transience', socketedItems: [] },
        { baseType: 'Transience', properties: [levelProperty(19)], socketedItems: [{ baseType: 'Vitality', support: true }] },
      ] },
    });
    for (const version of [ringBuild, xmlToBuild(buildToPobXml(ringBuild))]) {
      const groups = version.skills.filter(group => group.gems[0]?.gemId === 'poe2_transience');
      expect(groups.find(group => group.slot === 'Ring 1')?.gems).toHaveLength(1);
      expect(groups.find(group => group.slot === 'Ring 2')?.gems).toMatchObject([
        { gemId: 'poe2_transience', level: 19, fromItem: true },
        { gemId: 'poe2_vitalitysupport' },
      ]);
    }
  });

  it('drops duplicate Lv19 bare rows instead of valid Lv17 bare rows across 19/18/17 grants and does not match implicit Lv20 default to Ring 2', () => {
    // 1. Offhand/Offhand2/Offhand3 grants at 19/18/17 with [bare Lv19, bare Lv19, unlevelled Vitality, bare Lv17] -> [0, 20, 0]
    const threeGrantDupBare = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Offhand', name: 'The Sands of Time', baseType: 'Hourglass Focus', frameType: 3, implicitMods: ['Grants Skill: Level 19 Transience'] },
        { inventoryId: 'Offhand2', name: 'The Sands of Time', baseType: 'Hourglass Focus', frameType: 3, implicitMods: ['Grants Skill: Level 18 Transience'] },
        { inventoryId: 'Offhand3', name: 'The Sands of Time', baseType: 'Hourglass Focus', frameType: 3, implicitMods: ['Grants Skill: Level 17 Transience'] },
      ] },
      skills: { skills: [
        { baseType: 'Transience', properties: [levelProperty(19)], socketedItems: [] },
        { baseType: 'Transience', properties: [levelProperty(19)], socketedItems: [] },
        { baseType: 'Transience', socketedItems: [{ baseType: 'Vitality', support: true }] },
        { baseType: 'Transience', properties: [levelProperty(17)], socketedItems: [] },
        { inventoryId: 'SkillSlots', baseType: 'Fireball' },
      ] },
    });
    for (const version of [threeGrantDupBare, xmlToBuild(buildToPobXml(threeGrantDupBare))]) {
      const groups = version.skills.filter(group => group.gems[0]?.gemId === 'poe2_transience');
      expect(groups).toHaveLength(3);
      expect(groups.find(group => group.slot === 'Weapon 2')?.gems).toMatchObject([{ level: 19, fromItem: true }]);
      expect(groups.find(group => group.slot === 'Weapon 2 Swap')?.gems).toMatchObject([
        { level: 18, fromItem: true }, { gemId: 'poe2_vitalitysupport' },
      ]);
      expect(groups.find(group => group.slot === 'Weapon 2 Set 3')?.gems).toMatchObject([{ level: 17, fromItem: true }]);
      expect([1, 2, 3].map(set => calculateBuild({ ...version, activeWeaponSet: set as 1 | 2 | 3 }).defence.spiritReserved))
        .toEqual([0, 20, 0]);
    }

    // 2. Single unlevelled Transience + Vitality row with Ring Lv19 and Ring2 Lv20 grants attaches to Ring 1 (clearing Ring 2 keeps 20 Spirit)
    const ringUnlevelled = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Ring', baseType: 'Iron Ring', implicitMods: ['Grants Skill: Level 19 Transience'] },
        { inventoryId: 'Ring2', baseType: 'Iron Ring', implicitMods: ['Grants Skill: Level 20 Transience'] },
      ] },
      skills: { skills: [
        { baseType: 'Transience', socketedItems: [{ baseType: 'Vitality', support: true }] },
        { inventoryId: 'SkillSlots', baseType: 'Fireball' },
      ] },
    });
    for (const version of [ringUnlevelled, xmlToBuild(buildToPobXml(ringUnlevelled))]) {
      const group = version.skills.find(g => g.gems[0]?.gemId === 'poe2_transience');
      expect(group).toMatchObject({
        slot: 'Ring 1',
        gems: [{ gemId: 'poe2_transience', level: 19, fromItem: true }, { gemId: 'poe2_vitalitysupport' }],
      });
      const withoutRing2 = { ...version, equipped: { ...version.equipped } };
      delete withoutRing2.equipped['Ring 2'];
      expect(calculateBuild(withoutRing2).defence.spiritReserved).toBe(20);
    }
  });

  it.each([
    { secondEntry: false, support: false, weaponLevel: 19, set2Resist: 28 },
    { secondEntry: true, support: false, weaponLevel: 19, set2Resist: 28 },
    { secondEntry: false, support: true, weaponLevel: 19, set2Resist: 28 },
    { secondEntry: false, support: true, weaponLevel: 10, set2Resist: 23 },
  ])('keeps shared Impurity with a level $weaponLevel weapon grant (second entry: $secondEntry, Vitality: $support)', ({
    secondEntry, support, weaponLevel, set2Resist,
  }) => {
    const rawImpurity = (level: number) => ({ baseType: 'Impurity', properties: [levelProperty(level)] });
    const build = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Boots', name: 'Duskblight', baseType: 'Bold Sabatons', frameType: 3,
          implicitMods: ['Grants Skill: Level 14 Impurity'] },
        { inventoryId: 'Offhand2', name: 'Palm of the Dreamer', baseType: 'Shrine Sceptre', frameType: 3,
          implicitMods: [`Grants Skill: Level ${weaponLevel} Impurity`], explicitMods: ['+100 to Spirit'] },
      ] },
      skills: { skills: [
        { ...rawImpurity(14), ...(support ? { socketedItems: [{ baseType: 'Vitality', support: true }] } : {}) },
        ...(secondEntry ? [rawImpurity(weaponLevel)] : []),
        { inventoryId: 'SkillSlots', baseType: 'Archmage',
          properties: [{ name: 'Reservation', values: [['100 Spirit', 0]] }] },
      ] },
    });
    for (const version of [build, xmlToBuild(buildToPobXml(build))]) {
      expect(version.activeWeaponSet).toBe(1);
      const groups = version.skills.filter(group => group.gems[0]?.gemId === 'poe2_impurity');
      expect(groups.find(group => group.slot === 'Boots')).toMatchObject({
        source: expect.stringContaining('Duskblight'), sourceItemId: version.equipped.Boots, weaponSets: [1, 2, 3],
        gems: [expect.objectContaining({ level: 14, fromItem: true }),
          ...(support ? [expect.objectContaining({ gemId: 'poe2_vitalitysupport' })] : [])],
      });
      expect(groups.find(group => group.slot === 'Weapon 2 Swap')).toMatchObject({
        source: expect.stringContaining('Palm of the Dreamer'), sourceItemId: version.equipped['Weapon 2 Swap'], weaponSets: [2],
        gems: [expect.objectContaining({ level: weaponLevel, fromItem: true }),
          ...(support ? [expect.objectContaining({ gemId: 'poe2_vitalitysupport' })] : [])],
      });
      const equippedWithoutSwap = { ...version.equipped };
      delete equippedWithoutSwap['Weapon 2 Swap'];
      for (const [activeWeaponSet, equipped, bonusResist, activeGroups] of [
        [1, version.equipped, 23, 1], [2, version.equipped, set2Resist, 2], [2, equippedWithoutSwap, 23, 1],
      ] as const) {
        const { defence } = calculateBuild({ ...version, activeWeaponSet, equipped });
        const withoutImpurity = calculateBuild({
          ...version, activeWeaponSet, equipped: {},
          skills: version.skills.filter(group => group.gems[0]?.gemId !== 'poe2_impurity'),
        }).defence;
        expect(defence.chaosResist - withoutImpurity.chaosResist).toBe(bonusResist);
        expect(defence.spiritReserved).toBe(100);
        expect(defence.spiritReservations?.filter(entry => entry.gemId === 'poe2_impurity' && entry.activeInWeaponSet))
          .toMatchObject(Array.from({ length: activeGroups }, () => ({ baseFlat: support ? 20 : 0, reserved: 0 })));
      }
    }
  });

  it.each([
    ['Reservation', '20 Spirit'], ['保留', '20 精魂'],
  ])('ignores the reported Impurity reservation %s: %s', (name, reservation) => {
    const build = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Boots', name: 'Duskblight', baseType: 'Bold Sabatons', frameType: 3,
          implicitMods: ['Grants Skill: Level 14 Impurity'] },
        { inventoryId: 'Offhand2', baseType: 'Shrine Sceptre', explicitMods: ['+100 to Spirit'] },
      ] },
      skills: { skills: [
        { baseType: 'Impurity', properties: [{ name, values: [[reservation, 0]] }],
          socketedItems: [{ baseType: 'Vitality', support: true }] },
        { inventoryId: 'SkillSlots', baseType: 'Archmage' },
      ] },
    });
    for (const version of [build, xmlToBuild(buildToPobXml(build))]) {
      expect(version.activeWeaponSet).toBe(1);
      const group = version.skills.find(group => group.gems[0]?.gemId === 'poe2_impurity');
      expect(group).toMatchObject({ slot: 'Boots', sourceItemId: version.equipped.Boots,
        gems: [{ level: 14, fromItem: true }, { gemId: 'poe2_vitalitysupport' }] });
      expect(group?.gems[0]?.spiritReservationOverride).toBeUndefined();
      expect(group?.gems[0]?.noReservation).toBeUndefined();
      const { defence } = calculateBuild(version);
      expect(defence.spiritReservations?.find(entry => entry.groupId === group?.id))
        .toMatchObject({ baseFlat: 20, reserved: 0 });
      expect(defence.spiritReserved).toBe(100);
    }
  });

  it.each([0, 80])('counts Vitality once when Transience echoes its cost and other skills reserve %i Spirit', otherSpirit => {
    const build = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Offhand', name: 'The Sands of Time', baseType: 'Hourglass Focus', frameType: 3,
          implicitMods: ['Grants Skill: Level 19 Transience'] },
        { inventoryId: 'Offhand2', baseType: 'Shrine Sceptre', explicitMods: ['+100 to Spirit'] },
      ] },
      skills: { skills: [
        { baseType: 'Transience', properties: [{ name: 'Reservation', values: [['20 Spirit', 0]] }],
          socketedItems: [{ baseType: 'Vitality', support: true,
            properties: [{ name: 'Additional Reservation', values: [['20 Spirit', 0]] }] }] },
        ...(otherSpirit ? [{ inventoryId: 'SkillSlots', baseType: 'Arctic Armour', socketedItems: [
          { baseType: 'Clarity', support: true }, { baseType: 'Thornskin II', support: true },
        ] }] : []),
      ] },
    });
    expect(build.skills[0]?.gems[1]?.spiritReservationOverride).toBe(20);
    for (const version of [build, xmlToBuild(buildToPobXml(build))]) {
      expect(version.activeWeaponSet).toBe(1);
      const group = version.skills.find(group => group.gems[0]?.gemId === 'poe2_transience');
      expect(group?.gems).toMatchObject([
        { level: 19, fromItem: true }, { gemId: 'poe2_vitalitysupport' },
      ]);
      expect(group?.gems[0]?.spiritReservationOverride).toBeUndefined();
      expect(group?.gems[0]?.noReservation).toBeUndefined();
      const { defence } = calculateBuild(version);
      expect(defence.spiritReservations?.find(entry => entry.groupId === group?.id))
        .toMatchObject({ baseFlat: 20, reserved: 20 });
      expect(defence.spiritReserved).toBe(20 + otherSpirit);
    }
  });

  it.each([
    'Purity of Fire', 'Purity of Ice', 'Purity of Lightning',
  ])('keeps Set 1 when %s has a flat-Spirit support', skill => {
    const build = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Offhand', baseType: 'Shrine Sceptre',
          implicitMods: [`Grants Skill: Level 14 ${skill}`] },
        { inventoryId: 'Offhand2', baseType: 'Shrine Sceptre', explicitMods: ['+100 to Spirit'] },
      ] },
      skills: { skills: [
        { baseType: skill, socketedItems: [{ baseType: 'Vitality', support: true }] },
        { inventoryId: 'SkillSlots', baseType: 'Archmage' },
      ] },
    });
    expect(build.activeWeaponSet).toBe(1);
    const group = build.skills[0]!;
    expect(group.gems).toMatchObject([{ fromItem: true }, { gemId: 'poe2_vitalitysupport' }]);
    const { defence } = calculateBuild(build);
    expect(defence.spiritReservations?.find(entry => entry.groupId === group.id))
      .toMatchObject({ baseFlat: 20, reserved: 0 });
    expect(defence.spiritReserved).toBe(100);
  });

  it.each([
    { rowLevel: undefined, sharedSpirit: 20, swapSpirit: 0 },
    { rowLevel: 12, sharedSpirit: 20, swapSpirit: 0 },
    { rowLevel: 19, sharedSpirit: 0, swapSpirit: 20 },
  ])('keeps the shared Transience grant with merged row level $rowLevel', ({ rowLevel, sharedSpirit, swapSpirit }) => {
    const build = parseWeGamePoe2Build({
      equipments: { equipments: [
        { inventoryId: 'Helm', baseType: 'Iron Hat', implicitMods: ['Grants Skill: Level 12 Transience'] },
        { inventoryId: 'Offhand2', baseType: 'Shrine Sceptre', implicitMods: ['Grants Skill: Level 19 Transience'] },
      ] },
      skills: { skills: [{ baseType: 'Transience', properties: rowLevel === undefined ? undefined : [levelProperty(rowLevel)],
        socketedItems: [{ baseType: 'Vitality', support: true }] }] },
    });
    for (const version of [build, xmlToBuild(buildToPobXml(build))]) {
      const groups = version.skills.filter(group => group.gems[0]?.gemId === 'poe2_transience');
      expect(groups).toMatchObject([
        { slot: 'Helmet', weaponSets: [1, 2, 3], gems: [{ level: 12, fromItem: true },
          ...(sharedSpirit ? [{ gemId: 'poe2_vitalitysupport' }] : [])] },
        { slot: 'Weapon 2 Swap', weaponSets: [2], gems: [{ level: 19, fromItem: true },
          ...(swapSpirit ? [{ gemId: 'poe2_vitalitysupport' }] : [])] },
      ]);
      const equippedWithoutSwap = { ...version.equipped };
      delete equippedWithoutSwap['Weapon 2 Swap'];
      for (const [activeWeaponSet, equipped, reservedAmounts] of [
        [1, version.equipped, [sharedSpirit]], [2, version.equipped, [sharedSpirit, swapSpirit]],
        [2, equippedWithoutSwap, [sharedSpirit]],
      ] as const) {
        const { defence } = calculateBuild({ ...version, activeWeaponSet, equipped });
        const transience = defence.spiritReservations?.filter(entry => entry.gemId === 'poe2_transience' && entry.activeInWeaponSet);
        expect(transience?.map(entry => entry.reserved)).toEqual(reservedAmounts);
        expect(defence.spiritReserved).toBe(reservedAmounts.reduce<number>((total, reserved) => total + reserved, 0));
      }
    }
  });

  it.each([
    { inventoryIds: ['Ring', 'Ring2'], expected: [{ weaponSets: [1, 2, 3], slot: 'Ring 2' }] },
    { inventoryIds: ['Weapon', 'Offhand', 'Offhand2'], expected: [
      { weaponSets: [1], slot: 'Weapon 2' }, { weaponSets: [2], slot: 'Weapon 2 Swap' },
    ] },
  ])('chooses a matching-level grant within each scope from $inventoryIds', ({ inventoryIds, expected }) => {
    const build = parseWeGamePoe2Build({
      equipments: { equipments: inventoryIds.map((inventoryId, index) => ({
        inventoryId, baseType: inventoryId.startsWith('Ring') ? 'Iron Ring' : 'Shrine Sceptre',
        implicitMods: [`Grants Skill: Level ${index === 1 ? 19 : 18} Transience`],
      })) },
      skills: { skills: [{ inventoryId: null, baseType: 'Transience', properties: [levelProperty(19)] },
        { baseType: 'Fireball' }] },
    });
    const groups = build.skills.filter(group => group.gems[0]?.gemId === 'poe2_transience');
    expect(groups).toMatchObject(expected.map(group => ({ ...group, gems: [{ fromItem: true }] })));
  });

  it('defaults fallback skills to all three sets', () => {
    expect(parseWeGamePoe2Build({}).skills[0]?.weaponSets).toEqual([1, 2, 3]);
  });

  it('disambiguates CN active vs support gem homonyms (e.g. 元素汇流 Elemental Conflux vs Elemental Confluence)', () => {
    const build = parseWeGamePoe2Build({
      skills: {
        skills: [
          {
            inventoryId: 'SkillSlots',
            baseType: '雄鹿践踏',
            socketedItems: [
              { baseType: '元素汇流', support: true },
              { baseType: '元素汇流' },
            ],
          },
          {
            inventoryId: 'SkillSlots',
            baseType: '元素汇流',
            socketedItems: [],
          },
        ],
      },
    });
    expect(build.skills[0]?.gems.map((g) => g.gemId)).toEqual([
      'poe2_vividstampede',
      'poe2_elementalconfluencesupport',
      'poe2_elementalconfluencesupport',
    ]);
    expect(build.skills[1]?.gems.map((g) => g.gemId)).toEqual([
      'poe2_elementalconflux',
    ]);
  });

  it('matches prefixed WeGame roleProfile slugs, deprioritizes Parry, and scales campaign enemy defaults by character level', () => {
    const campaignBuild = parseWeGamePoe2Build({
      roleInfo: { role: { name: 'CampaignDuelist', level: 18, class_name: 'Duelist' } },
      roleProfile: {
        skills: [
          { name: 'player_melee_sword_shield', total_dps: '8038' },
          { name: 'channelled_bloodied_blade', total_dps: '2405' },
          { name: 'parry', total_dps: '1901' },
        ],
      },
      skills: {
        skills: [
          { inventoryId: null, baseType: '招架', properties: [{ name: '等级', values: [['1', 0]] }] },
          {
            inventoryId: 'SkillSlots',
            baseType: '浸血之刃',
            properties: [{ name: '等级', values: [['4', 0]] }],
            socketedItems: [{ baseType: '快速攻击 I', support: true }, { baseType: '狂怒 I', support: true }],
          },
          {
            inventoryId: 'SkillSlots',
            baseType: '充能挥砍',
            properties: [{ name: '等级', values: [['5', 0]] }],
            socketedItems: [{ baseType: '闪电协调', support: true }, { baseType: '元素军械 I', support: true }],
          },
        ],
      },
    });
    // Parry must never outscore linked active damage skills even when present in roleProfile
    expect(campaignBuild.mainSkillGroupId).toBe('wg_sg_2');
    // Lv.18 campaign character uses level-matched normal monster stats instead of Lv.84 Guardian defaults
    expect(campaignBuild.config).toMatchObject({
      enemyIsBoss: 'None',
      enemyLevel: 18,
      enemyArmour: 73,
      enemyEvasion: 144,
      enemyFireResist: 0,
      enemyColdResist: 0,
      enemyLightningResist: 0,
      enemyChaosResist: 0,
    });

    const endgameBuild = parseWeGamePoe2Build({
      roleInfo: { role: { name: 'EndgameDuelist', level: 92, class_name: 'Duelist' } },
    });
    expect(endgameBuild.config).toMatchObject({
      enemyIsBoss: 'Guardian',
      enemyLevel: 85,
      enemyFireResist: 30,
      enemyColdResist: 30,
      enemyLightningResist: 30,
      enemyChaosResist: 0,
    });
  });

  it('disambiguates PoE 2 1.0 node 15622 (Target: Cadigan\'s Forge) with and without grantedSkill', () => {
    const v1TreePath = path.resolve(process.cwd(), 'apps/web/public/data/poe2-tree-1_0.json');
    const v1Raw = JSON.parse(fs.readFileSync(v1TreePath, 'utf8'));
    registerTreeData(hydrateCompactTree(v1Raw));
    setLatestTreeVersion('poe2', '1_0');
    try {
      const tencentStats = [
        '• 已装备胸甲每有 5 点护甲与闪避值，符文结界上限 +1',
        '• 已装备胸甲每有 5 点能量护盾，符文结界上限 +2',
        '• 所选技能的符文结界消耗效益提高 100%，且不产生保留',
        '• 获得技能：<underline>{卡古兰残片}',
      ];

      // 1. With grantedSkill metadata path
      const withGrantedSkill = parseWeGamePoe2Build({
        roleInfo: { role: { name: 'InfiltratorWithGrant', level: 95, class_name: '潜行者' } },
        talentTree: {
          talent_tree: {
            hashes: [15622],
            skill_overrides: {
              '15622': {
                name: '目标：卡迪甘的锻炉',
                grantedSkill: 'Metadata/Items/Gem/SkillGemAscendancyRemnantsOfKalguur',
                stats: tencentStats,
              },
            },
          },
        },
      });
      expect(withGrantedSkill.tree.masteryEffects[15622]).toBe('51605');
      expect(withGrantedSkill.tree.nodeOverrides?.[15622]).toBeUndefined();

      // 2. Without grantedSkill (pure CN distinguishing stat-line fallback)
      const withoutGrantedSkill = parseWeGamePoe2Build({
        roleInfo: { role: { name: 'InfiltratorCnOnly', level: 95, class_name: '潜行者' } },
        talentTree: {
          talent_tree: {
            hashes: [15622],
            skill_overrides: {
              '15622': {
                name: '目标：卡迪甘的锻炉',
                stats: tencentStats,
              },
            },
          },
        },
      });
      expect(withoutGrantedSkill.tree.masteryEffects[15622]).toBe('51605');
      expect(withoutGrantedSkill.tree.nodeOverrides?.[15622]).toBeUndefined();
    } finally {
      setLatestTreeVersion('poe2', '0_5');
    }
  });

  it('fixes WeGame Emerald jewel socket detection, Spirit dedup, blockChance merge, TW props, untagged elemental damage, md.type buckets, grantedSkills, flags, and new slots', () => {
    const build = parseWeGamePoe2Build({
      roleInfo: { role: { name: 'WeGameCanonicalTester', level: 95, class_name: 'Stormweaver' } },
      equipments: {
        equipments: [
          {
            id: 'wg_body_full',
            inventoryId: 'BodyArmour',
            frameType: 2,
            name: '综合护甲',
            baseType: 'Simple Robe',
            ilvl: 84,
            doubleCorrupted: true,
            sanctified: true,
            mirrored: true,
            properties: [
              { name: '品質', values: [['+20%', 1]] },
              { name: '護甲', values: [['600', 1]] },
            ],
            sockets: [{ group: 0, type: 'rune' }, { group: 1, type: 'jewel' }],
            socketedItems: [
              { baseType: '完美钢铁符文' },
              {
                name: '嵌套翡翠',
                baseType: '翡翠',
                explicitMods: ['+15% 闪电抗性'],
                desecratedMods: ['+20 生命上限'],
              },
            ],
            desecratedMods: ['+25 力量'],
            mutatedMods: ['+18 敏捷'],
            explicitMods: ['击败时回复 2% 生命'],
          },
          {
            id: 'wg_sceptre_dedup',
            inventoryId: 'Offhand',
            frameType: 2,
            name: '测试权杖',
            baseType: 'Rattling Sceptre',
            properties: [{ name: '精魂', type: 25, values: [['150', 1]] }],
            grantedSkills: [{ name: '获得技能', values: [['等级 18 威能法印', 25]] }],
            explicitMods: ['+30 精魂', '该装备精魂降低 10%', '该装备精魂提高 50%', '+20 智慧'],
          },
          {
            id: 'wg_shield_block',
            inventoryId: 'Offhand2',
            frameType: 2,
            name: '测试塔盾',
            baseType: 'Splintered Tower Shield',
            properties: [{ name: '護甲', values: [['450', 1]] }],
          },
          {
            id: 'wg_untagged_ele',
            inventoryId: 'Weapon',
            frameType: 2,
            name: '元素武器',
            baseType: 'Claymore',
            properties: [
              { name: '元素傷害', values: [['10-20', 0], ['30-40', 0], ['50-60', 6]] },
              { name: '每秒攻擊次數', values: [['1.50', 0]] },
            ],
          },
          {
            id: 'wg_belt_charms',
            inventoryId: 'Belt',
            frameType: 2,
            baseType: 'Fine Belt',
            properties: [{ name: '咒符欄', values: [['3', 0]] }],
          },
          { id: 'wg_arm', inventoryId: 'IncursionArm', baseType: 'Example Arm' },
          { id: 'wg_leg', inventoryId: 'IncursionLeg', baseType: 'Example Leg' },
          { id: 'wg_arm_right', inventoryId: 'IncursionArmRight', baseType: 'Example Right Arm' },
          { id: 'wg_arm_left', inventoryId: 'IncursionArmLeft', baseType: 'Example Left Arm' },
          { id: 'wg_leg_right', inventoryId: 'IncursionLegRight', baseType: 'Example Right Leg' },
          { id: 'wg_leg_left', inventoryId: 'IncursionLegLeft', baseType: 'Example Left Leg' },
          { id: 'wg_chakra', inventoryId: 'Chakra', baseType: 'Example Chakra' },
          { id: 'wg_graft', inventoryId: 'Graft', baseType: 'Example Graft' },
        ],
      },
      jewels: {
        jewel_data: [
          {
            socket_id: 'PassiveJewel_0',
            jewel: {
              id: 'wg_j_typed',
              display_name: '类型珠宝',
              name: '翡翠',
              rarity: 2,
              ilvl: 81,
              mod_descriptions: [
                { type: 1, values: ['+1% to all Elemental Resistances'] },
                { type: 4, values: ['+15 to maximum Life'] },
                { type: 5, values: ['10% increased Cold Damage'] },
                { type: 0, values: ['12% increased Attack Speed\n+10 to Dexterity'] },
              ],
            },
          },
        ],
      },
    });

    const body = build.items[build.equipped['Body Armour']!]!;
    expect(body.quality).toBe(20);
    expect(body.itemLevel).toBe(84);
    expect(body.armourStats?.armour).toBe(600);
    expect(body.sockets).toBe('S J');
    expect(body.jewelSocketCount).toBe(1);
    expect(body.runes).toEqual(['Perfect Iron Rune']);
    expect(body.runes).not.toContain('翡翠');
    expect(body.corrupted).toBe(true);
    expect(body.doubleCorrupted).toBe(true);
    expect(body.sanctified).toBe(true);
    expect(body.mirrored).toBe(true);
    expect(body.explicits).toContain('+15% to Lightning Resistance');
    expect(body.explicits).toContain('+20 to maximum Life');
    expect(body.explicits).toContain('+25 to Strength');
    expect(body.explicits).toContain('+18 to Dexterity');
    expect(body.explicits).toContain('Recover 2% of maximum Life on Kill');
    expect(body.modLines).toContainEqual({ line: '+25 to Strength', bucket: 'explicit', desecrated: true });
    expect(body.modLines).toContainEqual({ line: '+18 to Dexterity', bucket: 'explicit', mutated: true });
    expect(body.rawText).toContain('{desecrated}+25 to Strength');
    expect(body.rawText).toContain('{mutated}+18 to Dexterity');
    expect(body.rawText).toContain('Twice Corrupted');
    expect(body.rawText).toContain('Sanctified');
    expect(body.rawText).toContain('Mirrored');

    const sceptre = build.items[build.equipped['Weapon 2']!]!;
    expect(sceptre.spiritBase).toBe(150);
    expect(sceptre.implicits).toContain('+150 to Spirit');
    expect(sceptre.implicits).toContain('Grants Skill: Level 18 Sigil of Power');
    expect(sceptre.grantedSkills).toEqual([{ name: 'Sigil of Power', level: 18 }]);
    expect(sceptre.explicits).toEqual(['+20 to Intelligence']);
    const xml = buildToPobXml(build);
    expect(xml).toContain('Grants Skill: Level 18 Sigil of Power');

    const shield = build.items[build.equipped['Weapon 2 Swap']!]!;
    expect(shield.armourStats?.armour).toBe(450);
    const baseShieldBlock = getBaseItemStats('Splintered Tower Shield', 0, 'poe2')?.armour?.blockChance;
    if (baseShieldBlock !== undefined) {
      expect(shield.armourStats?.blockChance).toBe(baseShieldBlock);
    }

    const weapon = build.items[build.equipped['Weapon 1']!]!;
    expect(weapon.weaponStats?.elementalDamage).toEqual({
      Fire: [10, 20],
      Cold: [30, 40],
      Lightning: [50, 60],
    });

    const belt = build.items[build.equipped.Belt!]!;
    expect(belt.charmSlots).toBe(3);
    expect(belt.rawText).toContain('Charm Slots: 3');

    expect(build.equipped.Arm).toBe('wg_wg_arm');
    expect(build.equipped.Leg).toBe('wg_wg_leg');
    expect(build.equipped).toMatchObject({
      'Arm 1': 'wg_wg_arm_right', 'Arm 2': 'wg_wg_arm_left',
      'Leg 1': 'wg_wg_leg_right', 'Leg 2': 'wg_wg_leg_left',
    });
    expect((build.equipped as Record<string, string | undefined>).Chakra).toBe('wg_wg_chakra');
    expect(build.equipped['Graft 1']).toBe('wg_wg_graft');

    const jewel = Object.values(build.items).find((it) => it.name === '类型珠宝')!;
    expect(jewel.itemLevel).toBe(81);
    expect(jewel.implicits).toEqual(['+1% to all Elemental Resistances']);
    expect(jewel.explicits).toEqual([
      '+15 to maximum Life',
      '10% increased Cold Damage',
      '12% increased Attack Speed',
      '+10 to Dexterity',
    ]);
    expect(jewel.explicits.every((l) => !l.includes('\n'))).toBe(true);
    expect(jewel.modLines).toContainEqual({ line: '+15 to maximum Life', bucket: 'explicit', fractured: true });
    expect(jewel.modLines).toContainEqual({ line: '10% increased Cold Damage', bucket: 'explicit', desecrated: true });
    expect(jewel.rawText).toContain('{fractured}+15 to maximum Life');
    expect(jewel.rawText).toContain('{desecrated}10% increased Cold Damage');
  });

  it('prefers a Meta trigger group with a damaging payload spell (Cast on Critical + Comet) over Blood of the Arena even when the buff is ranked first', () => {
    const bundle: WeGamePoe2Bundle = {
      roleInfo: { role: { name: 'MetaHero', level: 92, class_name: 'Stormweaver' } },
      roleProfile: {
        skills: [
          { name: 'Blood of the Arena', total_dps: 50000 },
          { name: 'Comet', total_dps: 12000 },
        ],
      },
      talentTree: { talent_tree: { hashes: [54447] } },
      equipments: { equipments: [] },
      skills: {
        skills: [
          {
            baseType: 'Blood of the Arena',
            properties: [{ name: 'Level', values: [['20', 0]] }],
            socketedItems: [{ baseType: 'Cannibalism II', support: true }],
          },
          {
            baseType: 'Cast on Critical',
            properties: [{ name: 'Level', values: [['20', 0]] }],
            socketedItems: [{ baseType: 'Comet', support: false, properties: [{ name: 'Level', values: [['20', 0]] }] }],
          },
        ],
      },
    };
    const build = parseWeGamePoe2Build(bundle);
    const mainGroup = build.skills.find((sg) => sg.id === build.mainSkillGroupId);
    expect(mainGroup?.gems.some((g) => g.gemId === 'poe2_comet')).toBe(true);
    expect(mainGroup?.gems[0]?.gemId).not.toBe('poe2_bloodofthearena');
  });

  it('indexes mainActiveSkillIndex against calculator-selectable PoE 2 actives when a profile item leads with War Banner', () => {
    const build = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        items: [
          {
            inventoryId: 'BodyArmour',
            baseType: 'Simple Robe',
            socketedItems: [
              { baseType: 'War Banner' },
              { baseType: 'Spark' },
              { baseType: 'Despair' },
            ],
          },
        ],
      },
    });
    const mainGroup = build.skills.find((sg) => sg.id === build.mainSkillGroupId)!;
    expect(mainGroup.gems.map((g) => g.gemId)).toEqual(['poe2_warbanner', 'poe2_spark', 'poe2_despair']);
    // War Banner is excluded from PoE 2 calculator selectable actives; Spark is index 1 (not 2 = Despair).
    expect(mainGroup.mainActiveSkillIndex ?? 1).toBe(1);
  });
});

it.each(['Elemental Discharge', '元素解放'])('binds the second wand grant for a bare %s row and preserves support sockets', name => {
  const build = parseWeGamePoe2Build({
    equipments: { equipments: [{
      inventoryId: 'Weapon', baseType: 'Dueling Wand',
      implicitMods: ['Grants Skill: Level 20 Spellslinger', 'Grants Skill: Level 20 Elemental Discharge'],
      fracturedMods: ['Trigger Elemental Discharge when you Consume Ignite'],
    }] },
    skills: { skills: [
      { baseType: 'Spellslinger' },
      { baseType: name, socketedItems: [{ baseType: 'Fire Mastery', support: true }] },
      { baseType: 'Spark', inventoryId: 'SkillSlots', socketedItems: [{ baseType: name, support: true }] },
    ] },
  });
  for (const imported of [build, xmlToBuild(buildToPobXml(build))]) {
    const groups = imported.skills.filter(g => g.slot === 'Weapon 1');
    expect(groups).toHaveLength(2);
    expect(groups[1]?.source).toMatch(/^Item:/);
    expect(groups[1]?.gems[0]).toMatchObject({
      gemId: 'TriggeredElementalDischargeOnConsumeIgnitePlayer', level: 20, fromItem: true,
      skillIdAttr: 'TriggeredElementalDischargeOnConsumeIgnitePlayer',
    });
    expect(imported.skills[2]?.gems[1]?.gemId).toBe('poe2_elementaldischarge');
  }
});

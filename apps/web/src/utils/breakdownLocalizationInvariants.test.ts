import fs from 'node:fs';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { calculateBuild } from '@webpob/calc';
import { importBuildFromCode, xmlToBuild } from '@webpob/codec';
import type { Build, GameId } from '@webpob/core';
import { createSamplePoe1Build, createSamplePoe2Build, getTreeForGame, registerUniques, type CompactUniquesPayload } from '@webpob/data';
import { registerOracleData, rootDir, snapshots } from '../../../../packages/calc/src/oracleTestFixtures';
import {
  buildPassiveNodeNameMap, classifyBreakdownSourceCategory, localizeBreakdownSource, localizeItemNameIfKnown,
  resolveBreakdownSourceTarget,
} from './breakdownSourceLabel';

const markup = /\[[^|\]]+\|[^\]]+\]/;
const untranslatedPrefix = /(?:^|[:：]\s*)[A-Za-z][A-Za-z0-9 '&/.-]*(?:\s*\([^)]*\))?\s*[:：]|(?:^|[:：]\s*)(?:New Item|Guard|MoltenShell|ArcaneCloak)\b/;
const enginePrefix = /(?:^|[:：]\s*)(?:Item|Socketed|Unique|Flask|Jewel|Cluster(?: Notable| Small)?|PoE 2 Rune|Skill|Weapon Base|Unarmed|Config|Support|Channel Support|Tree|Ascendancy|Spectre|Companion|Guardian|Animate Guardian|Trigger Rate|Bandit|Pantheon|Class|Custom Mod(?:ifiers?)?|Campaign (?:Base Spirit|Quest Bonus))(?=\s*(?:[:(]|$)| Base)/i;
const engineTag = /\[(?:Physical|Fire|Cold|Lightning|Chaos|Implicit|Base|LUT)\]|\((?:(?:Totem )?Action Speed|Enemy(?: Res| Debuff)?|Main Hand|Off Hand|Base Time|Quality|Enemy|Exposure|Life Recovery Rate|Average(?: Repeat)?|Low Life|Exerted|[^)]*\d+ Rage|[^)]*Devotion|[^)]*overridden damage bonus|[^)]*Stage \d+ Scaling|min Str\/Int[^)]*)\)/;
const engineLabel = /^(?:Temporal Chains|Acceleration Shrine|Greater Shocking Shrine|Tailwind|Instant Skill|Cooldown Cap|Crossbow Reload Cycle|Action Speed Total|Added Base Time|Alternating Weapon Speed|Speed Multiplier Rounding|Triggered Skill|Dual Wielding|Life Recovery Rate Total|Transfiguration of Mind|Exerted Attacks|Consecrated Ground|Withered|Life After Conversion|Damage Multiplier Rounding|(?:Armour|Energy Shield|Evasion) After Equipment Modifiers)(?:$|\s*[([])/;
const namedTreeMaps = new Map<string, ReturnType<typeof buildPassiveNodeNameMap>>();

function auditBuild(build: Build, requiredSources: readonly RegExp[] = []) {
  const tree = getTreeForGame(build.game, build.tree.treeVersion);
  let nodeNameMap = namedTreeMaps.get(`${build.game}:${tree.version}`);
  if (!nodeNameMap) {
    nodeNameMap = buildPassiveNodeNameMap(tree);
    namedTreeMaps.set(`${build.game}:${tree.version}`, nodeNameMap);
  }
  const sources = calculateBuild(build).breakdowns.flatMap((row) => row.sources.map((source) => source.source));
  expect(sources.length).toBeGreaterThan(0);
  for (const pattern of requiredSources) {
    expect(sources.some((source) => pattern.test(source)), String(pattern)).toBe(true);
  }
  for (const source of new Set(sources)) {
    const context = { build, tree, nodeNameMap };
    const radius = source.match(/^Radius Jewel \((\d+)\):/);
    if (radius) {
      expect(resolveBreakdownSourceTarget(source, undefined, context)).toEqual({ kind: 'tree', nodeId: Number(radius[1]) });
    }
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const localized = localizeBreakdownSource(source, locale, build.game, context);
      const description = `${locale} ${source} → ${localized}`;
      expect(localized, description).not.toMatch(markup);
      expect(localized, description).not.toMatch(/\bFourUnique\w+/i);
      if (locale === 'en') {
        const expected = source.replace(/\[[^|\]]+\|([^\]]+)\]/g, '$1')
          .replace(/\bFourUnique\w+\b/gi, id => localizeItemNameIfKnown(id, locale, build.game, undefined, context));
        expect(localized).toBe(expected);
      } else {
        expect(localized, description).not.toMatch(untranslatedPrefix);
        expect(localized, description).not.toMatch(enginePrefix);
        expect(localized, description).not.toMatch(engineTag);
        expect(localized, description).not.toMatch(engineLabel);
      }
    }
  }
}

const targetedBuilds = [
  ['poe1_spectre_naval_officer_warlord', /Spectre:/],
  ['poe1_animate_guardian_kingmaker_tyrant', /Animate Guardian:/],
  ['poe1_v054_ir_shrine_spellslinger_deathmarked', /Trigger Rate: Spellslinger/],
  ['poe1_glacial_hammer_trauma_100pct_asm', /(?:Trauma|Action Speed)/],
  ['poe1_tornadoshot_80pct_asm_boots_tailwind', /Tailwind \(Action Speed\)/],
  ['poe2_crossbow_additional_bolt_instant_reload', /Crossbow Reload Cycle/],
  ['poe2_cross_weapon_set_sigil_of_power', /Sigil of Power/],
  ['poe2_kernel_f4_incoming_evade_deflection', /Tree: Gem(?:rot|bloom|crust) Skull/],
] as const;

describe('Breakdown provenance localization', () => {
  // Let the fork process Vitest IPC replies between synchronous build audits.
  afterEach(async () => { await setImmediate(); });

  beforeAll(() => {
    registerOracleData();
    for (const game of ['poe1', 'poe2'] as const) {
      registerUniques(JSON.parse(fs.readFileSync(
        path.join(rootDir, `apps/web/public/data/${game}-uniques.json`), 'utf8',
      )) as CompactUniquesPayload);
    }
  });

  it.each([
    ['Minion: Gigantic', 'auras', '召唤物: 巨型体型', '召喚物: 巨型體型'],
    ['Minion: Rage', 'auras', '召唤物: 盛怒', '召喚物: 盛怒'],
    ['Minion: Command skill cooldown recovery', 'auras', '召唤物: 号令技能冷却回复', '召喚物: 號令技能冷卻回復'],
    ['Minion: Non-damaging water bubble', 'auras', '召唤物: 无伤害水泡', '召喚物: 無傷害水泡'],
    ['Minion: Non-damaging skill (Skill: Melee)', 'auras', '召唤物: 无伤害技能 (近战)', '召喚物: 無傷害技能 (近戰)'],
    ['Minion Repeats (Average)', 'skills', '召唤物重复施放 (平均)', '召喚物重複施放 (平均)'],
    ['Minion Repeats (Poison)', 'skills', '召唤物重复施放 (中毒)', '召喚物重複施放 (中毒)'],
    ['Minion Configuration', 'config', '召唤物配置', '召喚物配置'],
    ['Minion equipment: Weapon 1', 'gear', '召唤物装备: 主手武器', '召喚物裝備: 主手武器'],
    ['Parent: Unholy Might', 'auras', '角色继承: 邪恶之力', '角色繼承: 邪惡之力'],
    ['Parent: Command skill damage', 'auras', '角色继承: 号令技能伤害', '角色繼承: 號令技能傷害'],
    ['Parent: Main Hand Damage', 'auras', '角色继承: 主手武器附加伤害', '角色繼承: 主手武器附加傷害'],
    ['Parent: AllyDamage', 'auras', '角色继承: 友方伤害', '角色繼承: 友方傷害'],
    ['Parent: AllyAttackSpeed', 'auras', '角色继承: 友方攻击速度', '角色繼承: 友方攻擊速度'],
    ['Parent: AllyLightningMin', 'auras', '角色继承: 友方最小闪电伤害', '角色繼承: 友方最小閃電傷害'],
    ['Parent: AllyDamageGainAsFire', 'auras', '角色继承: 友方额外获得火焰伤害', '角色繼承: 友方額外獲得火焰傷害'],
    ['Parent: CompanionGainAsCold', 'auras', '角色继承: 伙伴额外获得冰霜伤害', '角色繼承: 夥伴額外獲得冰冷傷害'],
    ['Parent: CompanionPoisonChance', 'auras', '角色继承: 伙伴中毒几率', '角色繼承: 夥伴中毒機率'],
    ['Monster: Allied Spectre and Beast damage fixup', 'auras', '怪物特性: 友方灵体与野兽伤害修正', '怪物特性: 友方幽魂與野獸傷害修正'],
    ['Monster Skill: Melee', 'skills', '怪物技能: 近战', '怪物技能: 近戰'],
    ['Aura/Buff: Flesh Offering [Minion Aura]', 'auras', '光环/增益: 血肉奉献 [召唤物光环]', '光環/增益: 血肉奉獻 [召喚物光環]'],
    ['Buff: Feeding Frenzy', 'auras', '增益: 狂噬', '增益: 豢養狂熱'],
    ['Unholy Might', 'auras', '邪恶之力', '邪惡之力'],
    ['Chaotic Might', 'auras', '混沌之力', '混沌之力'],
    ['Minion Attacks always hit', 'auras', '召唤物攻击必中', '召喚物攻擊必中'],
    ['Aura/Buff: Flesh Offering Buff/Offering effect', 'auras', '光环/增益: 血肉奉献 (增益/奉献效果)', '光環/增益: 血肉奉獻 (增益/奉獻效果)'],
    ['Aura/Buff: Flesh Offering (Lv.20) [Minion Offering] Buff/Offering effect', 'auras',
      '光环/增益: 血肉奉献 (Lv.20) [召唤物奉献] (增益/奉献效果)', '光環/增益: 血肉奉獻 (Lv.20) [召喚物奉獻] (增益/奉獻效果)'],
  ] as const)('classifies and translates minion provenance %s', (source, category, cn, tw) => {
    expect(classifyBreakdownSourceCategory(source)).toBe(category);
    for (const game of ['poe1', 'poe2'] as const) {
      expect(localizeBreakdownSource(source, 'en', game)).toBe(source);
      expect(localizeBreakdownSource(source, 'zh-CN', game)).toBe(cn);
      expect(localizeBreakdownSource(source, 'zh-TW', game)).toBe(tw);
    }
  });

  it.each([
    ['Config: Player Shocked', '配置: 角色被感电', '配置: 角色被感電'],
    ['Config: Vulnerability', '配置: 脆弱诅咒', '配置: 脆弱詛咒'],
    ['Config: Elemental Weakness', '配置: 元素要害诅咒', '配置: 元素要害詛咒'],
    ['Config: Flammability', '配置: 易燃诅咒', '配置: 易燃詛咒'],
    ['Config: Frostbite', '配置: 冻伤诅咒', '配置: 凍傷詛咒'],
    ['Config: Conductivity', '配置: 导电诅咒', '配置: 導電詛咒'],
    ['Config: Despair', '配置: 绝望诅咒', '配置: 絕望詛咒'],
    ['Config: Temporal Chains', '配置: 时空锁链诅咒', '配置: 時空鎖鏈詛咒'],
    ['Config: Map -Max Resistances', '配置: 地图降低最大抗性', '配置: 地圖降低最大抗性'],
    ['Campaign Penalty', '剧情抗性惩罚', '章節抗性懲罰'],
    ['Endgame Resistance Penalty', '剧情抗性惩罚', '章節抗性懲罰'],
    ['Base Max Resistance', '基础最大抗性', '基礎最大抗性'],
    ['Shield Base Block', '盾牌基础格挡', '盾牌基礎格擋'],
    ['Dual Wield Base Block', '双持基础格挡', '雙持基礎格擋'],
    ['Base', '基础值', '基礎值'],
    ['Power Charges (4)', '暴击球 (4)', '暴擊球 (4)'],
    ['Frenzy Charges (2)', '狂怒球 (2)', '狂怒球 (2)'],
    ['Endurance Charges (3)', '耐力球 (3)', '耐力球 (3)'],
  ] as const)('translates defence provenance %s in both games', (source, cn, tw) => {
    for (const game of ['poe1', 'poe2'] as const) {
      expect(localizeBreakdownSource(source, 'en', game)).toBe(source);
      expect(localizeBreakdownSource(source, 'zh-CN', game)).toBe(cn);
      expect(localizeBreakdownSource(source, 'zh-TW', game)).toBe(tw);
    }
  });

  it.each([
    ['poe1', 'Minion: Viper Strike', '召唤物: 毒蛇打击', '召喚物: 毒蛇打擊'],
    ['poe2', 'Minion: Viper Strike', '召唤物: 蝮蛇打击', '召喚物: 毒蛇打擊'],
    ['poe1', 'Monster: Wicker Man', '怪物特性: 柳条人', '怪物特性: 柳條人'],
    ['poe1', 'Timeless Keystone: Transcendence (Militant Faith)', '永恒基石: 超然 (军团的信仰)', '永恆基石: 超然 (軍團的信仰)'],
    ['poe1', 'Timeless Keystone: Divine Flesh', '永恒基石: 神圣血肉', '永恆基石: 神聖血肉'],
    ['poe2', 'Campaign Quest: Fire', '剧情奖励: 火焰', '章節獎勵: 火焰'],
    ['poe2', 'Campaign Quest: Cold', '剧情奖励: 冰霜', '章節獎勵: 冰冷'],
    ['poe2', 'Campaign Quest: Lightning', '剧情奖励: 闪电', '章節獎勵: 閃電'],
    ['poe2', 'Campaign Quest: Chaos', '剧情奖励: 混沌', '章節獎勵: 混沌'],
    ['poe2', 'Campaign Quest: Spirit', '剧情奖励: 精魂', '章節獎勵: 精魂'],
    ['poe2', 'Campaign Quest: Strength', '剧情奖励: 力量', '章節獎勵: 力量'],
    ['poe2', 'Radius Jewel (21984): Controlled Metamorphosis', '范围珠宝 (#21984): 可控变形', '範圍珠寶 (#21984): 受控的蛻變'],
    ['poe2', 'Radius Jewel: Controlled Metamorphosis', '范围珠宝: 可控变形', '範圍珠寶: 受控的蛻變'],
    ['poe1', 'Threshold Jewel (26725): New Item', '门槛珠宝 (#26725): 自定义物品', '門檻珠寶 (#26725): 自訂物品'],
    ['poe1', 'Jewel (26725): New Item', '珠宝: 自定义物品', '珠寶: 自訂物品'],
    ['poe1', 'Cluster Small (26725): New Item', '星团小点: 自定义物品', '星團小點: 自訂物品'],
    ['poe1', 'Cluster Notable (26725): New Item', '星团核心: 自定义物品', '星團核心: 自訂物品'],
    ['poe1', 'Skill: Guard', '主动技能: 护卫技能', '主動技能: 防衛技能'],
    ['poe1', 'Skill: MoltenShell', '主动技能: 熔岩护盾', '主動技能: 熔岩護盾'],
    ['poe1', 'Skill: ArcaneCloak', '主动技能: 奥术斗篷', '主動技能: 秘能披風'],
    ['poe1', 'Item (Leg): Infected Leg [Implicit]', '装备 (柳条人 · 下肢): 感染之腿 [基底]', '裝備 (柳條人 · 下肢): 感染之腿 [基底]'],
    ['poe1', 'Item (Leg): Greater Infected Leg', '装备 (柳条人 · 下肢): 高阶感染之腿', '裝備 (柳條人 · 下肢): 高階感染之腿'],
    ['poe1', 'Tree: Runegraft of Treachery', '天赋: 背叛符文嫁接', '天賦: 背叛符文嫁接'],
    ['poe1', 'Tree: Runegraft of the Warp', '天赋: 扭曲符文嫁接', '天賦: 扭曲符文嫁接'],
  ] as const)('translates %s source %s', (game, source, cn, tw) => {
    expect(localizeBreakdownSource(source, 'en', game)).toBe(source);
    expect(localizeBreakdownSource(source, 'zh-CN', game)).toBe(cn);
    expect(localizeBreakdownSource(source, 'zh-TW', game)).toBe(tw);
    if (source.startsWith('Tree: Runegraft')) {
      expect(resolveBreakdownSourceTarget(source)).toEqual({ kind: 'tree' });
    }
    if (source.startsWith('Item (Leg):')) {
      expect(resolveBreakdownSourceTarget(source)).toEqual({ kind: 'items', slot: 'Leg' });
    }
  });

  for (const game of ['poe1', 'poe2', 'poe2-1_0'] as const) {
    const { builds } = JSON.parse(fs.readFileSync(path.join(rootDir, `fixtures/ninja/${game}-builds.json`), 'utf8')) as {
      builds: Array<{ id: string; pobCode: string }>;
    };
    it.each(builds)(`${game} ninja $id`, ({ pobCode }) => auditBuild(importBuildFromCode(pobCode).build));
  }

  it('loads the complete Oracle corpus', () => {
    expect(snapshots.length).toBeGreaterThanOrEqual(389);
  });

  it.each(snapshots)('$id', ({ xml }) => auditBuild(xmlToBuild(xml)));

  it.each(targetedBuilds)('exercises %s provenance', (id, sourcePattern) => {
    const snapshot = snapshots.find((entry) => entry.id === id);
    expect(snapshot).toBeDefined();
    const build = xmlToBuild(snapshot!.xml);
    auditBuild(build, [sourcePattern]);
  });

  it.each([
    ['self-curse and shrine', ['poe1_glacialhammer'], { playerCursedWithTemporalChains: 20, buffAccelerationShrine: true }, [
      /Temporal Chains on Self/, /Acceleration Shrine/,
    ]],
    ['instant skill', ['poe1_bloodrage'], {}, [/Instant Skill/]],
    ['channelled trigger', ['poe1_arc', 'poe1_supportcastwhilechannelling'], {}, [/Trigger Rate: Cast while Channelling/]],
  ] as const)('exercises a synthetic PoE 1 %s build', (_name, gemIds, rawInputs, requiredSources) => {
    const base = createSamplePoe1Build();
    auditBuild({
      ...base,
      tree: { ...base.tree, allocatedNodeIds: [] },
      items: {},
      equipped: {},
      mainSkillGroupId: 'main',
      skills: [{
        id: 'main', label: 'Main', enabled: true,
        gems: gemIds.map((gemId) => ({ instanceId: gemId, gemId, level: 20, quality: 0, enabled: true })),
      }],
      config: { ...base.config, rawInputs },
    }, requiredSources);
  });

  it('exercises a synthetic PoE 2 meta gem and its payload', () => {
    const base = createSamplePoe2Build();
    auditBuild({
      ...base,
      classId: 'Monk',
      ascendancyId: 'Invoker',
      tree: { ...base.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
      items: {
        staff: {
          id: 'staff', name: 'Test Staff', baseName: 'Gothic Quarterstaff', rarity: 'RARE', slotType: 'Weapon 1',
          quality: 0, implicits: [], explicits: [],
          weaponStats: {
            weaponType: 'Quarterstaff', twoHanded: true, physicalMin: 40, physicalMax: 80,
            attacksPerSecond: 1.4, critChance: 10,
          },
        },
      },
      equipped: { 'Weapon 1': 'staff' },
      config: {
        ...base.config, usePowerCharges: true, powerCharges: 3,
        rawInputs: { hollowFormChannelDps: true, usePowerCharges: true, powerCharges: 3 },
      },
      mainSkillGroupId: 'meta',
      skills: [{
        id: 'meta', label: 'Meta', enabled: true,
        gems: ['poe2_hollowform', 'poe2_icestrike'].map((gemId) => ({
          instanceId: gemId, gemId, level: 20, quality: 20, enabled: true,
        })),
      }],
    }, [/Hollow Form Channel Base/, /Hollow Form Clones/]);
  });

  it.each<[GameId, string]>([
    ['poe1', 'Trigger Rate: Cast while Channelling'],
    ['poe1', 'Instant Skill'],
    ['poe1', 'Temporal Chains on Self (Action Speed)'],
    ['poe1', 'Acceleration Shrine (Action Speed)'],
    ['poe2', 'Trigger Rate: [MetaTrigger|Meta Trigger]'],
    ['poe2', 'Skill: [Deflection|Deflection]'],
    ['poe2', 'Monster Skill: Skill: [Melee|Melee] (Enemy)'],
    ['poe2', 'Minion: Non-damaging skill (Skill: [Guard|Guard] (Quality))'],
  ])('localizes %s %s', (game, source) => {
    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      const localized = localizeBreakdownSource(source, locale, game);
      expect(localized).toMatch(/\p{Script=Han}/u);
      expect(localized).not.toMatch(markup);
      expect(localized).not.toMatch(untranslatedPrefix);
      expect(localized).not.toMatch(enginePrefix);
      expect(localized).not.toMatch(engineTag);
      expect(localized).not.toMatch(engineLabel);
    }
  });

  it('preserves imported item names ending in prototype keys or known qualifier words', () => {
    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      expect(localizeBreakdownSource('Item (Ring 1): Dread Band (constructor)', locale, 'poe1'))
        .toContain('Dread Band (constructor)');
      expect(localizeBreakdownSource('Item (Ring 1): Dread Band (Life)', locale, 'poe1'))
        .toContain('Dread Band (Life)');
      expect(() => localizeBreakdownSource('Unknown (toString)', locale, 'poe1')).not.toThrow();
    }
  });

  it('localizes PoE 2 Decay breakdown sources cleanly across en, zh-CN, and zh-TW', () => {
    expect(localizeBreakdownSource('Skill: Profane Decay', 'en', 'poe2')).toBe('Skill: Profane Decay');
    expect(localizeBreakdownSource('Skill: Profane Decay', 'zh-CN', 'poe2')).toBe('主动技能: 亵渎腐朽');
    expect(localizeBreakdownSource('Skill: Profane Decay', 'zh-TW', 'poe2')).toBe('主動技能: 褻瀆腐朽');

    expect(localizeBreakdownSource('Enemy always has Decay', 'en', 'poe2')).toBe('Enemy always has Decay');
    expect(localizeBreakdownSource('Enemy always has Decay', 'zh-CN', 'poe2')).toBe('敌人始终处于腐朽状态');
    expect(localizeBreakdownSource('Enemy always has Decay', 'zh-TW', 'poe2')).toBe('敵人始終處於腐朽狀態');

    expect(localizeBreakdownSource('227.4 / 2668.1 × 100 (max 100%)', 'en', 'poe2')).toBe('227.4 / 2668.1 × 100 (max 100%)');
    expect(localizeBreakdownSource('227.4 / 2668.1 × 100 (max 100%)', 'zh-CN', 'poe2')).toBe('227.4 / 2668.1 × 100（最高 100%）');
    expect(localizeBreakdownSource('227.4 / 2668.1 × 100 (max 100%)', 'zh-TW', 'poe2')).toBe('227.4 / 2668.1 × 100（最高 100%）');
  });
});

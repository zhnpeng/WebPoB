import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, CalcOutput, GameId, Locale, LocalizedText } from '@webpob/core';
import {
  createSamplePoe1Build, createSamplePoe2Build, getGemsForGame, getTreeForGame,
  hydrateCompactTree, registerBaseItems, registerClassesData, registerClusterNotables,
  registerGemsData, registerLocaleOverlay, registerPoe2RunesData, registerTreeData, registerUniques, setLatestTreeVersion,
  cleanDynamicEntityName, interpolateLocaleStat, applyLocaleOverlayToClusters, getAllClusterNotables,
  type CompactBaseItemsPayload, type CompactClusterNotablesPayload, type CompactGemsPayload,
  type CompactTreePayload, type CompactUniquesPayload, type LocaleOverlayPack,
} from '@webpob/data';
import { importBuildFromCode, parseItemText } from '@webpob/codec';
import {
  localizeStatLine, localizeText, normalizeStatLineToEn, normalizeStatLineToPoe2En,
  toSimplifiedZh, toTraditionalZh,
} from '@webpob/i18n';
import { calculateBuild } from './index.js';
import { collectAllocatedAnointNodes } from './jewelAndTreeSetup.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dataDir = path.join(root, 'apps/web/public/data');
const read = <T,>(file: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8')) as T;
const locales: Locale[] = ['en', 'zh-CN', 'zh-TW'];
const chineseLocales = ['zh-CN', 'zh-TW'] as const;
const games: GameId[] = ['poe1', 'poe2'];
const leaks = /\[[^\]|]+\|[^\]]+\]|\{\d+\}|\b(?:undefined|NaN)\b/;
const han = /[\u3400-\u9fff]/;
const stripTags = (line: string): string => line.replace(/\{[^}]*\}/g, '').trim();
const fixtures: Array<{ id: string; build: Build }> = [];
const overlays = {} as Record<GameId, LocaleOverlayPack>;

function canonical(line: string, game: GameId): string {
  return game === 'poe2' ? normalizeStatLineToPoe2En(line, { target: 'import', item: true }) : normalizeStatLineToEn(line);
}

function cleanBuild(game: GameId): Build {
  const build = game === 'poe1' ? createSamplePoe1Build() : createSamplePoe2Build();
  build.items = {};
  build.equipped = {};
  build.ascendancyId = '';
  build.tree.allocatedNodeIds = [];
  build.tree.weaponSet1NodeIds = [];
  build.tree.weaponSet2NodeIds = [];
  build.tree.masteryEffects = {};
  build.config.customMods = '';
  build.skills = [{ id: 'spell', label: 'Benchmark spell', enabled: true, gems: [{ instanceId: 'spell-gem', gemId: game === 'poe1' ? 'poe1_arc' : 'poe2_spark', level: 20, quality: 0, enabled: true }] }];
  build.mainSkillGroupId = 'spell';
  return build;
}

function metrics(output: CalcOutput): Record<string, number> {
  const { offence, defence } = output;
  return {
    totalDps: offence.totalDps, effectiveHitPool: defence.effectiveHitPool,
    life: defence.life, energyShield: defence.energyShield, armour: defence.armour,
    mana: defence.mana, spirit: defence.spirit, spiritReserved: defence.spiritReserved,
    spiritUnreserved: defence.spiritUnreserved, fireResist: defence.fireResist,
    coldResist: defence.coldResist, lightningResist: defence.lightningResist, chaosResist: defence.chaosResist,
  };
}

describe('Trilingual benchmark: official entities, endgame affixes and clipboard calculation identity', () => {
  beforeAll(() => {
    for (const game of games) {
      const classes = read<{ classes: Parameters<typeof registerClassesData>[1] }>(`${game}-classes.json`);
      registerClassesData(game, classes.classes);
      registerBaseItems(read<CompactBaseItemsPayload>(`${game}-bases.json`));
      registerGemsData(game, read<CompactGemsPayload>(`${game}-gems.json`));
      registerUniques(read<CompactUniquesPayload>(`${game}-uniques.json`));
      // Preserve historical versions used by shared builds as well as the current trees.
      for (const file of fs.readdirSync(dataDir).filter(file => new RegExp(`^${game}-tree-[\\d_]+\\.json$`).test(file))) {
        registerTreeData(hydrateCompactTree(read<CompactTreePayload>(file)));
      }
      setLatestTreeVersion(game, game === 'poe1' ? '3_30' : '1_0');
      overlays[game] = read<LocaleOverlayPack>(`${game}-i18n-zh-TW.json`);
      registerLocaleOverlay(game, 'zh-TW', overlays[game]);
      const fixture = JSON.parse(fs.readFileSync(path.join(root, `fixtures/ninja/${game}-builds.json`), 'utf8')) as { builds: Array<{ id: string; pobCode: string }> };
      fixtures.push(...fixture.builds.map(entry => ({ id: entry.id, build: importBuildFromCode(entry.pobCode).build })));
    }
    registerClusterNotables(read<CompactClusterNotablesPayload>('poe1-clusters.json'));
    registerPoe2RunesData(read('poe2-runes.json'));
  });

  it('Gate 1: official entity names have clean EN/CN/TW display strings at the required thresholds', () => {
    function assertNames(names: LocalizedText[], minimum: number, label: string): void {
      expect(names.length, label).toBeGreaterThan(0);
      for (const locale of locales) {
        const strings = names.map(name => localizeText(name, locale));
        expect(strings.filter(name => name.trim() && !leaks.test(name)).length / strings.length, `${label}/${locale}`).toBeGreaterThanOrEqual(minimum);
        for (const name of strings) expect(name, `${label}/${locale}`).not.toMatch(leaks);
      }
    }
    for (const game of games) {
      const overlay = overlays[game];
      const classes = read<{ classes: Array<{ id: string; name: LocalizedText; ascendancies: Array<{ id: string; name: LocalizedText }> }> }>(`${game}-classes.json`).classes;
      assertNames(classes.map(cls => ({ ...cls.name, zhTw: overlay.classes[cls.id] })), 1, `${game}/classes`);
      assertNames(classes.flatMap(cls => cls.ascendancies.map(asc => ({ ...asc.name, zhTw: overlay.ascendancies[asc.id] }))), 1, `${game}/ascendancies`);
      const tree = getTreeForGame(game, game === 'poe1' ? '3_30' : '0_5');
      assertNames(Object.values(tree.nodes).filter(node => node.kind !== 'start').map(node => node.name), 0.99, `${game}/passives`);
      assertNames(getGemsForGame(game).filter(gem => gem.category === 'active' || gem.category === 'support').map(gem => gem.name), 0.98, `${game}/gems`);
      const bases = read<CompactBaseItemsPayload>(`${game}-bases.json`).bases;
      assertNames(Object.entries(bases).map(([en, base]) => ({ en, zh: base.zh ?? '', zhTw: overlay.bases[en] ?? base.zhTw })), 0.98, `${game}/bases`);
      const uniques = read<CompactUniquesPayload>(`${game}-uniques.json`).uniques;
      assertNames(uniques.map(unique => ({ en: unique.en, zh: unique.zh ?? '', zhTw: overlay.uniques[unique.en] })), 0.98, `${game}/uniques`);
      for (const node of Object.values(tree.nodes)) {
        for (const line of [...node.stats, ...(node.statsZh ?? []), ...(node.statsZhTw ?? [])]) expect(line).not.toMatch(leaks);
        for (const mastery of node.masteryEffects ?? []) {
          for (const line of [...mastery.stats, ...(mastery.statsZh ?? []), ...(mastery.statsZhTw ?? [])]) expect(line).not.toMatch(leaks);
        }
      }
      for (const lines of [...Object.values(overlay.masteries), ...Object.values(overlay.clusterStats ?? {})]) {
        for (const line of lines) expect(line).not.toMatch(leaks);
      }
      if (game === 'poe1') {
        const clusters = getAllClusterNotables();
        applyLocaleOverlayToClusters(clusters);
        for (const cluster of clusters) for (const line of [...cluster.st, ...(cluster.sz ?? []), ...(cluster.szTw ?? [])]) expect(line).not.toMatch(leaks);
        for (const file of fs.readdirSync(dataDir).filter(name => /^poe1-tree-.*\.json$/.test(name))) {
          const historical = read<CompactTreePayload>(file);
          for (const node of historical.nodes) for (const mastery of node.me ?? []) {
            for (const line of mastery.sz ?? []) expect(line, `${file}/mastery ${mastery.id}`).not.toMatch(leaks);
          }
        }
      }
    }
    // Test future runtime payloads too: static corrections alone cannot protect new exports.
    expect(cleanDynamicEntityName('幽魂：{0}')).toBe('幽魂');
    expect(interpolateLocaleStat('增加 {0}% 效果，持續 {1} 秒', '15% increased Effect for 8 seconds')).toBe('增加 15% 效果，持續 8 秒');
    expect(interpolateLocaleStat('增加 {0}% 效果', 'No numeric roll')).toBe('No numeric roll');
  });

  it('Gate 1: hydrates future CN/TW mastery rolls and wrapped cluster rolls without leaking placeholders', () => {
    const original = overlays.poe1;
    const raw = read<CompactTreePayload>('poe1-tree-3_30.json');
    const node = raw.nodes.find(entry => entry.me?.length)!;
    const masteryId = node.me![0]!.id;
    const cluster = { en: 'Synthetic Wrapped Notable', st: [
      'Auras from your Skills have 8% increased Effect on you for', 'each Herald affecting you, up to a maximum of 40%',
    ] };
    try {
      registerLocaleOverlay('poe1', 'zh-TW', { ...original,
        masteries: { ...original.masteries, [masteryId]: ['增加 {0}% 效果'] },
        clusterStats: { ...original.clusterStats, [cluster.en]: ['每個影響你的捷光環，', '增加 {0}% 光環效果，最多 40%'] },
      });
      const hydrated = hydrateCompactTree({ ...raw, nodes: [{ ...node,
        me: [{ id: masteryId, st: ['37% increased Effect'], sz: ['效果提高 {0}%'] }],
      }] });
      expect(hydrated.nodes[node.id]!.masteryEffects![0]!.statsZh).toEqual(['效果提高 37%']);
      expect(hydrated.nodes[node.id]!.masteryEffects![0]!.statsZhTw).toEqual(['增加 37% 效果']);
      applyLocaleOverlayToClusters([cluster]);
      expect((cluster as typeof cluster & { szTw?: string[] }).szTw).toEqual(['每個影響你的捷光環，', '增加 8% 光環效果，最多 40%']);
    } finally {
      registerLocaleOverlay('poe1', 'zh-TW', original);
    }
  });

  it('Gate 2: at least 95% of real item/jewel/flask affixes localize, and 98% round-trip', () => {
    const lines = fixtures.flatMap(({ build }) => Object.values(build.items).flatMap(item => [...item.implicits, ...item.explicits].map(line => ({ game: build.game, line: stripTags(line) })))).filter(({ line }) => line);
    expect(fixtures).toHaveLength(12);
    expect(lines.length).toBeGreaterThan(2000);
    for (const locale of chineseLocales) {
      let localized = 0, roundTrips = 0;
      for (const { line, game } of lines) {
        const translated = localizeStatLine(line, locale);
        expect(translated).not.toMatch(leaks);
        if (translated === line || !han.test(translated.replace(/^羁绊：|^羈絆：/, ''))) continue;
        localized++;
        if (canonical(translated, game).toLowerCase() === canonical(line, game).toLowerCase()) roundTrips++;
      }
      expect(localized / lines.length, `${locale}: ${localized}/${lines.length} affixes`).toBeGreaterThanOrEqual(0.95);
      expect(roundTrips / localized, `${locale}: ${roundTrips}/${localized} round trips`).toBeGreaterThanOrEqual(0.98);
    }
  });

  it('Gate 3: every endgame build recalculates within 0.1% or one point after both Chinese round trips', async () => {
    for (const { id, build } of fixtures) {
      await new Promise<void>(resolve => setImmediate(resolve));
      const baseline = metrics(calculateBuild(build));
      for (const locale of chineseLocales) {
        const variant = structuredClone(build);
        for (const item of Object.values(variant.items)) {
          const reparse = (line: string): string => {
            const tags = line.match(/^(?:\{[^}]*\})+/)?.[0] ?? '';
            return tags + canonical(localizeStatLine(line.slice(tags.length), locale), build.game);
          };
          item.implicits = item.implicits.map(reparse);
          item.explicits = item.explicits.map(reparse);
        }
        const actual = metrics(calculateBuild(variant));
        for (const [key, expected] of Object.entries(baseline)) {
          expect(Number.isFinite(actual[key]), `${id}/${locale}/${key}`).toBe(true);
          expect(Math.abs(actual[key]! - expected), `${id}/${locale}/${key}: ${actual[key]} vs ${expected}`).toBeLessThanOrEqual(Math.max(1, Math.abs(expected) * 0.001));
          expect(actual[key], `${id}/${locale}/${key}: zero calculation drift`).toBe(expected);
        }
      }
    }
  }, 180_000);

  it('Gate 3: PoE 2 native elemental attack wording preserves the item modifier scope', () => {
    const build = cleanBuild('poe2');
    build.classId = 'Ranger';
    build.skills[0]!.gems[0]!.gemId = 'poe2_lightningarrow';
    const bow = parseItemText(`Item Class: Bows
Rarity: Rare
Benchmark Bow
Crude Bow
--------
Physical Damage: 100-200
Lightning Damage: 100-150
Critical Hit Chance: 5%
Attacks per Second: 1.4`, 'bow', 'poe2')!;
    const ring = parseItemText(`Rarity: Rare
Benchmark Ring
Iron Ring
--------
60% increased Elemental Damage with Attacks`, 'ring', 'poe2')!;
    build.items = { [bow.id]: bow, [ring.id]: ring };
    build.equipped = { 'Weapon 1': bow.id, 'Ring 1': ring.id };
    const baseline = metrics(calculateBuild(build));
    expect(baseline.totalDps).toBeGreaterThan(0);
    for (const locale of chineseLocales) {
      const variant = structuredClone(build);
      variant.items[ring.id]!.explicits = ring.explicits.map(line => canonical(localizeStatLine(line, locale), 'poe2'));
      expect(variant.items[ring.id]!.explicits).toContain('60% increased Elemental Damage with Attacks');
      expect(metrics(calculateBuild(variant))).toEqual(baseline);
    }
  });

  it('Gate 3: the six corpus aliases retain single-line item mods and custom damage multipliers', () => {
    const lines = [
      'Gain 15% of Damage as Extra Damage of all Elements',
      '95% increased effect of Socketed Items', '40% increased effect of Socketed Augment Items',
      '34% increased Critical Damage Bonus for Attack Damage',
      '60% increased Elemental Damage with Attacks', '60% increased Elemental Damage with Attack Skills',
      'Reflects opposite Ring',
    ];
    for (const locale of chineseLocales) for (const line of lines) {
      const localized = localizeStatLine(line, locale);
      const normalized = normalizeStatLineToPoe2En(localized, { target: 'import', item: true });
      expect(normalized, `${locale}/${line}`).toBe(line === 'Reflects opposite Ring' ? 'Reflects your other Ring' : line);
      expect(normalized).not.toContain('\n');
    }
    for (const game of games) {
      const baseline = cleanBuild(game);
      baseline.config.customMods = '100% more melee damage\n39% More projectile damage\n20% less Spell Damage';
      const expected = metrics(calculateBuild(baseline));
      for (const locale of chineseLocales) {
        const variant = structuredClone(baseline);
        variant.config.customMods = baseline.config.customMods.split('\n').map(line => canonical(localizeStatLine(line, locale), game)).join('\n');
        expect(metrics(calculateBuild(variant))).toEqual(expected);
      }
    }
  });

  const clipboardCases: Array<{ game: GameId; base: string; cnBase: string; twBase: string; itemClass: string; cnClass: string; slot: 'Body Armour' | 'Amulet' | 'Weapon 1'; properties: string[]; cnProperties: string[]; twProperties: string[]; mods: string[]; cnMods: string[]; twMods: string[] }> = [
    {
      game: 'poe1', base: 'Vaal Regalia', cnBase: '瓦尔法衣', twBase: '瓦爾法衣', itemClass: 'Body Armours', cnClass: '胸甲', slot: 'Body Armour',
      properties: ['Quality: +20% (augmented)', 'Energy Shield: 520 (augmented)'],
      cnProperties: ['品质: +20%（已增强）', '能量护盾: 520（已增强）'],
      twProperties: ['品質: +20%（已增強）', '能量護盾: 520（已增強）'],
      mods: ['+88 to maximum Life', '85% increased Energy Shield', '+42% to Fire Resistance', '+36% to Cold Resistance'],
      cnMods: ['最大生命 +88', '能量护盾提高 85%', '火焰抗性 +42%', '冰霜抗性 +36%'],
      twMods: ['+88 最大生命', '增加 85% 能量護盾', '+42% 火焰抗性', '+36% 冰冷抗性'],
    },
    {
      game: 'poe1', base: 'Onyx Amulet', cnBase: '黑曜护身符', twBase: '黑曜護身符', itemClass: 'Amulets', cnClass: '项链', slot: 'Amulet', properties: [], cnProperties: [], twProperties: [],
      mods: ['+1 to Level of all Skill Gems', '+30% to Global Critical Strike Multiplier', '+79 to maximum Life', '+38% to Cold Resistance', '+35% to Lightning Resistance'],
      cnMods: ['所有技能宝石等级 +1', '全局暴击伤害加成 +30%', '最大生命 +79', '冰霜抗性 +38%', '闪电抗性 +35%'],
      twMods: ['所有技能寶石等級 +1', '全局暴擊加成 +30%', '+79 最大生命', '+38% 冰冷抗性', '+35% 閃電抗性'],
    },
    {
      game: 'poe2', base: 'Omen Sceptre', cnBase: '征兆权杖', twBase: '徵兆權杖', itemClass: 'Sceptres', cnClass: '权杖', slot: 'Weapon 1',
      properties: ['Quality: +20% (augmented)', 'Spirit: 160'], cnProperties: ['品质: +20%（已增强）', '精魂: 160'], twProperties: ['品質: +20%（已增強）', '精魂: 160'],
      mods: ['40% increased Spirit', 'Allies in your Presence deal 25% increased Damage', '+3 to Level of all Minion Skills', '+30% to Fire Resistance'],
      cnMods: ['精魂提高 40%', '在场的友军伤害提高 25%', '所有召唤生物技能等级 +3', '火焰抗性 +30%'],
      twMods: ['增加 40% 精魂', '在場的友軍傷害增加 25%', '所有召喚生物技能等級 +3', '+30% 火焰抗性'],
    },
    {
      game: 'poe2', base: 'Chain Vestments', cnBase: '锁链法衣', twBase: '鎖鏈法衣', itemClass: 'Body Armours', cnClass: '胸甲', slot: 'Body Armour',
      properties: ['Quality: +20% (augmented)', 'Armour: 560 (augmented)', 'Energy Shield: 160 (augmented)'],
      cnProperties: ['品质: +20%（已增强）', '护甲: 560（已增强）', '能量护盾: 160（已增强）'],
      twProperties: ['品質: +20%（已增強）', '護甲值: 560（已增強）', '能量護盾: 160（已增強）'],
      mods: ['85% increased Armour and Energy Shield', '+40 to Spirit', '+38% to Fire and Cold Resistances', '+25 to Strength', '+70 to maximum Life'],
      cnMods: ['护甲和能量护盾提高 85%', '精魂 +40', '火焰和冰霜抗性 +38%', '力量 +25', '最大生命 +70'],
      twMods: ['增加 85% 護甲與能量護盾', '+40 精魂', '+38% 火焰與冰冷抗性', '+25 力量', '+70 最大生命'],
    },
  ];

  for (const example of clipboardCases) it(`Gate 4: ${example.game} ${example.base} full EN/CN/TW clipboard calculation identity`, () => {
    const texts = [
      [`Item Class: ${example.itemClass}`, 'Rarity: Rare', 'Benchmark Guard', example.base, '--------', ...example.properties, '--------', ...example.mods],
      [`物品类别: ${example.cnClass}`, '稀有度: 稀有', '基准守卫', example.cnBase, '--------', ...example.cnProperties, '--------', ...example.cnMods],
      [`物品種類: ${toTraditionalZh(example.cnClass)}`, '稀有度: 稀有', '基準守衛', example.twBase, '--------', ...example.twProperties, '--------', ...example.twMods],
    ].map(lines => lines.join('\n'));
    const results = texts.map((text, index) => {
      const item = parseItemText(text, 'clipboard', example.game);
      expect(item, `${example.base}/${locales[index]}`).not.toBeNull();
      expect(item!.baseName).toBe(example.base);
      expect(item!.slotType).toBe(example.slot);
      expect([...item!.implicits, ...item!.explicits].every(line => !han.test(line))).toBe(true);
      const build = cleanBuild(example.game);
      build.items[item!.id] = item!;
      build.equipped[example.slot] = item!.id;
      return metrics(calculateBuild(build));
    });
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
    expect(results[0]!.totalDps).toBeGreaterThan(0);
  });

  it('Gate 5: official CN/TW terminology, native TW order and at least 90% official shared-template alignment and 86% overall shared tree-line alignment', () => {
    const probes = [
      ['10% increased Attack Speed with Quarterstaves', '节杖', '細杖'],
      ['12% increased Damage with Crossbows', '战弩', '十字弓'],
      ['15% increased Damage with Spears', '战矛', '戰矛'],
      ['15% increased Freeze Buildup', '冻结积蓄值', '冰凍累積'],
      ['15% increased Stun Buildup', '晕眩积蓄值', '暈眩累積'],
      ['6% increased Ignite Magnitude', '点燃强度', '點燃幅度'],
      ['15% increased Critical Spell Damage Bonus', '法术暴击伤害加成', '法術暴擊傷害加成'],
      ['20% increased Mana Regeneration Rate', '魔力再生率', '魔力回復率'],
      ['Critical Strikes have Culling Strike', '终结', '撲殺'],
    ];
    for (const [en, cnTerm, twTerm] of probes) {
      expect(localizeStatLine(en!, 'zh-CN')).toContain(cnTerm);
      const tw = localizeStatLine(en!, 'zh-TW');
      expect(tw).toContain(twTerm);
      if (en!.includes(' increased ')) expect(tw).toMatch(/^增加\s*[\d.]+%/);
      expect(canonical(tw, 'poe2').toLowerCase()).toBe(en!.toLowerCase());
    }
    for (const [en, cn, tw] of [
      ['Martial Prowess', '武艺精湛', '武術英勇'],
      ['Widespread Destruction', '毁天灭地', '毀滅擴散'],
      ['Primordial Bond', '原初之缚', '原始連繫'],
      ['Feed the Fury', '怒火盛宴', '豢養狂怒'],
    ]) {
      const line = `1 Added Passive Skill is ${en}`;
      expect(localizeStatLine(line, 'zh-CN')).toContain(cn);
      expect(localizeStatLine(line, 'zh-TW')).toContain(tw);
      for (const locale of chineseLocales) expect(normalizeStatLineToEn(localizeStatLine(line, locale))).toBe(line);
    }
    // Compare terminology and word order, allowing whitespace/punctuation and
    // numeric rolls to vary. Different official descriptions remain alternatives.
    const signature = (text: string): string => text.toLowerCase()
      .replace(/長矛/g, '戰矛')
      .replace(/[+-]?\d+(?:\.\d+)?/g, '#')
      .replace(/[\s，,、：:。.%+]/g, '');
    const references = new Map<string, { en: string; cn: Set<string>; tw: Set<string> }>();
    for (const game of games) {
      const tree = read<CompactTreePayload>(`${game}-tree-${game === 'poe1' ? '3_30' : '0_5'}.json`);
      for (const node of tree.nodes) for (const [index, en] of (node.st ?? []).entries()) {
        const entry = references.get(signature(en)) ?? { en, cn: new Set<string>(), tw: new Set<string>() };
        const cn = node.sz?.[index], tw = overlays[game].nodeStats[String(node.id)]?.[index];
        if (cn && !leaks.test(cn)) entry.cn.add(signature(cn));
        if (tw && !leaks.test(tw)) entry.tw.add(signature(tw));
        references.set(signature(en), entry);
      }
    }
    // PoE 2 1.0 and item templates can match the same English tree line but use
    // different client wording. Score the official subset and full pool separately.
    const officialTemplateKeys = new Set(
      read<Array<[string, string, string?]>>('i18n-item-templates.json')
        .map(([en]) => signature(en.replace(/\{\d+\}/g, '1'))),
    );
    const normalizeGrantVerb = (s: string, locale: Locale) =>
      s.replace(/^授予技能/, locale === 'zh-TW' ? '獲得技能' : '获得技能');
    for (const [locale, key] of [['zh-CN', 'cn'], ['zh-TW', 'tw']] as const) {
      let shared = 0, matched = 0, officialShared = 0, officialMatched = 0;
      const mismatches: string[] = [];
      for (const [refSig, reference] of references.entries()) {
        if (!reference[key].size) continue;
        const localized = localizeStatLine(reference.en, locale);
        if (!han.test(localized)) continue;
        shared++;
        const locSig = signature(localized);
        const isMatch = reference[key].has(locSig) || reference[key].has(normalizeGrantVerb(locSig, locale));
        if (isMatch) matched++;
        else mismatches.push(`${reference.en}: ${localized}`);
        if (officialTemplateKeys.has(refSig)) {
          officialShared++;
          if (isMatch) officialMatched++;
        }
      }
      expect(officialShared, `${locale} shared official templates`).toBeGreaterThan(200);
      expect(officialMatched / officialShared, `${locale} official: ${officialMatched}/${officialShared}; ${mismatches.slice(0, 8).join('; ')}`).toBeGreaterThanOrEqual(0.90);
      expect(shared, `${locale} all localized shared tree lines`).toBeGreaterThan(900);
      expect(matched / shared, `${locale} all: ${matched}/${shared}; ${mismatches.slice(0, 8).join('; ')}`).toBeGreaterThanOrEqual(0.86);
    }
  });

  it('Gate 5: native verb-front TW and legacy verb-final TW paste exactly like English', () => {
    const en = ['85% increased Armour', '20% increased Attack Speed with Quarterstaves', '15% increased Freeze Buildup', '6% increased Ignite Magnitude', '30% more Spell Damage', '20% less Damage', 'Critical Strikes have Culling Strike'];
    const nativeTw = ['增加 85% 該裝備的護甲', '增加 20% 細杖攻擊速度', '增加 15% 冰凍累積', '增加 6% 點燃幅度', '30% 更多法術傷害', '20% 更少傷害', '暴擊具有撲殺'];
    const legacyTw = ['該裝備的護甲提高 85%', '細杖攻擊速度增加 20%', '冰凍累積增加 15%', '點燃幅度增加 6%', '法術傷害更多 30%', '傷害更少 20%', '暴擊具有撲殺'];
    const outputs = [en, nativeTw, legacyTw].map((mods, index) => {
      const text = `${index ? '物品種類: 胸甲\n稀有度: 稀有\n測試守衛\n鎖鏈法衣' : 'Item Class: Body Armours\nRarity: Rare\nBenchmark Guard\nChain Vestments'}\n--------\n${mods.join('\n')}`;
      const item = parseItemText(text, 'native-tw', 'poe2')!;
      expect(item).not.toBeNull();
      expect(item.explicits).toHaveLength(en.length);
      item.explicits.forEach((line, modIndex) => expect(canonical(line, 'poe2').toLowerCase()).toBe(en[modIndex]!.toLowerCase()));
      const build = cleanBuild('poe2');
      build.items[item.id] = item;
      build.equipped['Body Armour'] = item.id;
      return metrics(calculateBuild(build));
    });
    expect(outputs[1]).toEqual(outputs[0]);
    expect(outputs[2]).toEqual(outputs[0]);
  });

  it('preserves exact PoE 1 passive node identity for TW 設定 amulet pastes and CN/TW Forbidden Flame/Flesh pairs', () => {
    const tree = getTreeForGame('poe1', '3_30');
    const parseAmulet = (mod: string) => parseItemText(
      `Rarity: RARE\nTest\nGold Amulet\nImplicits: 0\n${mod}`,
      'amulet',
      'poe1',
    )!;
    const enAmulet = parseAmulet('Allocates Fangs of the Viper');
    const twAmulet = parseAmulet('設定 毒蛇之牙');
    expect(twAmulet.explicits).toEqual(['Allocates Fangs of the Viper']);
    const enBuild = cleanBuild('poe1');
    enBuild.items[enAmulet.id] = enAmulet;
    enBuild.equipped.Amulet = enAmulet.id;
    const twBuild = cleanBuild('poe1');
    twBuild.items[twAmulet.id] = twAmulet;
    twBuild.equipped.Amulet = twAmulet.id;
    const enNodes = collectAllocatedAnointNodes(enBuild, tree, new Set()).map((n) => n.id);
    const twNodes = collectAllocatedAnointNodes(twBuild, tree, new Set()).map((n) => n.id);
    expect(twNodes).toEqual(enNodes);
    expect(twNodes).toContain(46408);
    expect(twNodes).not.toContain(32227);

    // Forbidden Flame + Forbidden Flesh pairing for Assassin's Knife in the Back (node 21264)
    const jewelSockets = Object.values(tree.nodes).filter((n) => n.kind === 'jewel').slice(0, 2);
    expect(jewelSockets).toHaveLength(2);
    const [sock1, sock2] = [jewelSockets[0]!.id, jewelSockets[1]!.id];
    const testForbiddenLocale = (flameMod: string, fleshMod: string) => {
      const b = cleanBuild('poe1');
      b.classId = 'shadow';
      b.ascendancyId = 'assassin';
      b.tree.allocatedNodeIds = [sock1, sock2];
      const flame = parseItemText(
        `Rarity: UNIQUE\nForbidden Flame\nCrimson Jewel\nImplicits: 0\nRequires Class Shadow\n${flameMod}`,
        'ff_flame',
        'poe1',
      )!;
      const flesh = parseItemText(
        `Rarity: UNIQUE\nForbidden Flesh\nCobalt Jewel\nImplicits: 0\nRequires Class Shadow\n${fleshMod}`,
        'ff_flesh',
        'poe1',
      )!;
      b.items[flame.id] = flame;
      b.items[flesh.id] = flesh;
      b.tree.socketedJewels = { [sock1]: flame.id, [sock2]: flesh.id };
      return collectAllocatedAnointNodes(b, tree, new Set([sock1, sock2])).map((n) => n.id);
    };
    const enForbidden = testForbiddenLocale(
      'Allocates Knife in the Back if you have the matching modifier on Forbidden Flesh',
      'Allocates Knife in the Back if you have the matching modifier on Forbidden Flame',
    );
    const cnForbidden = testForbiddenLocale(
      localizeStatLine('Allocates Knife in the Back if you have the matching modifier on Forbidden Flesh', 'zh-CN', 'poe1'),
      localizeStatLine('Allocates Knife in the Back if you have the matching modifier on Forbidden Flame', 'zh-CN', 'poe1'),
    );
    const twForbidden = testForbiddenLocale(
      localizeStatLine('Allocates Knife in the Back if you have the matching modifier on Forbidden Flesh', 'zh-TW', 'poe1'),
      localizeStatLine('Allocates Knife in the Back if you have the matching modifier on Forbidden Flame', 'zh-TW', 'poe1'),
    );
    expect(enForbidden).toContain(21264);
    expect(cnForbidden).toEqual(enForbidden);
    expect(twForbidden).toEqual(enForbidden);
  });

  it('every converted Han character used by tracked localized affixes converts back', () => {
    const chars = new Set(fixtures.flatMap(({ build }) => Object.values(build.items).flatMap(item => [...item.implicits, ...item.explicits])).flatMap(line => [...localizeStatLine(stripTags(line), 'zh-CN')]).filter(char => han.test(char)));
    for (const char of chars) {
      // Phrase substitutions are tested by Gate 2; this isolates the character table.
      const traditional = toTraditionalZh(char);
      if (traditional !== char) expect(toSimplifiedZh(traditional), char).toBe(char);
    }
  });
});

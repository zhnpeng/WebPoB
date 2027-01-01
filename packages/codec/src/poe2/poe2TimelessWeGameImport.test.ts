import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput } from '@webpob/core';
import {
  getTimelessJewelData, getTreeForGame, hydrateCompactTree, registerBaseItems, registerClassesData, registerGemsData,
  registerTimelessJewelData, registerTreeData, setLatestTreeVersion,
} from '@webpob/data';
import { POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS } from '@webpob/i18n';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';
import { POE2_V1_JEWEL_SLOTS } from './exportMetadata.js';
import { parseWeGamePoe2Build, type WeGameSkillOverride } from './wegameImporter.js';

let calculateBuild: (build: Build) => CalcOutput;
let runCalcSetup: (build: Build) => { db: {
  getEvalContext(): { stats: Record<string, number> };
  calcStat(stat: string): { sources: { source: string; value: number }[] };
} };
beforeAll(async () => {
  // Keep the reverse dependency on the calculator test-only.
  ({ calculateBuild, runCalcSetup } = await vi.importActual<{
    calculateBuild: typeof calculateBuild; runCalcSetup: typeof runCalcSetup;
  }>('@webpob/calc'));
  const read = (file: string) => JSON.parse(readFileSync(
    new URL('../../../../apps/web/public/data/poe2-' + file + '.json', import.meta.url), 'utf8',
  ));
  registerBaseItems(read('bases'));
  registerClassesData('poe2', read('classes'));
  registerGemsData('poe2', read('gems'));
  registerTimelessJewelData('poe2', read('timeless-jewels'));
  registerTreeData(hydrateCompactTree(read('tree-1_0')));
  setLatestTreeVersion('poe2', '1_0');
}, 60_000);

// Connected Witch path to the socket, Pain Attunement and Heart of the Brave.
const path = [
  54447, 4739, 22419, 18407, 47555, 53697, 3041, 59795, 10156, 6744, 49357, 32194, 28002,
  49938, 30494, 11741, 39131, 55596, 45569, 2672, 28267, 38615, 47931, 33722, 55048, 16820,
];
const holyProtector = [...path, 7527, 4140, 4725, 49593, 34493, 54964, 23078];
const heroicOwner = 'Heroic Tragedy:Medved:100:38615';
const abyssOwner = 'Undying Hate:Amanamu:100:38615';

function wegame(overrides: Record<number, WeGameSkillOverride>, {
  conqueror = '梅德维德', hashes = path, set2 = false, desecratedMods = [] as string[],
} = {}) {
  const abyss = conqueror === '阿曼娜姆';
  return parseWeGamePoe2Build({
    roleInfo: { role: { class_name: 'Witch', level: 90 } },
    talentTree: { talent_tree: {
      hashes, skill_overrides: overrides, specialisations: set2 ? { set2: [38615] } : {},
    } },
    jewels: { jewel_data: !conqueror ? [] : [{
      socket_id: 'PassiveJewel_' + POE2_V1_JEWEL_SLOTS.indexOf(38615),
      jewel: {
        display_name: abyss ? '不朽之恨' : '英雄的悲歌', name: '永恒珠宝', rarity: 3, desecratedMods,
        mod_descriptions: [{ type: 0, values: abyss
          ? ['赞颂以阿曼娜姆之名亵渎的 100 个灵魂', '范围内的天赋被深渊抑制']
          : ['纪念 100 件' + conqueror + '世系值得传唱的事迹', '范围内的天赋被卡古兰抑制'],
        }],
      },
    }] },
  });
}

function roundTrip(build: Build) {
  return xmlToBuild(buildToPobXml(build));
}

describe('WeGame Timeless Jewel skill overrides', () => {
  it.each([
    ['炽炎之地', 'Scorched Earth', '[Fire|火焰]', 'Fire', '智慧', 'Intelligence', 'grantedIntelligence', 'int'],
    ['焦土', 'Scorched Earth', '火焰', 'Fire', '智慧', 'Intelligence', 'grantedIntelligence', 'int'],
    ['争夺掌控权', 'Wrest Control', '闪电', 'Lightning', '力量', 'Strength', 'grantedStrength', 'str'],
    ['冬日寒林', 'Winter Forest', '冰霜', 'Cold', '敏捷', 'Dexterity', 'grantedDexterity', 'dex'],
  ] as const)('keeps %s with both its damage and its attribute', (zh, name, elementZh, element, attrZh, attr, field, key) => {
    const build = wegame({
      33722: { stats: ['+5 [Intelligence|智慧]'] },
      16820: { name: '[Passive|' + zh + ']', [field]: 15, stats: [elementZh + '伤害提高 40%\n+15 ' + attrZh] },
    });
    const expected = { str: 7, dex: 7, int: 20 };
    expected[key] += 15;
    for (const current of [build, roundTrip(build)]) {
      expect(current.tree.attributeOverrides).toEqual({ 33722: 'int' });
      expect(current.tree.nodeOverrides).toEqual({
        16820: { name, stats: ['40% increased ' + element + ' Damage', '+15 to ' + attr], conqueredBy: heroicOwner },
      });
      expect(calculateBuild(current).defence).toMatchObject(expected);
    }
  });

  it.each([['沃拉娜', 'Vorana'], ['奥罗什', 'Olroth']])('binds %s and normalizes Blind and Pierce', (zh, en) => {
    const build = wegame({
      16820: { name: '腐化幻象', stats: ['30% increased Critical Hit Chance for Spells\n击中敌人时有 5% 的几率致盲敌人'] },
      28267: { name: '钢胆魄力', stats: ['10% increased Cast Speed', '有+10%滿溢機率穿透一個目標'] },
    }, { conqueror: zh });
    const conqueredBy = 'Heroic Tragedy:' + en + ':100:38615';
    expect(build.tree.nodeOverrides).toEqual({
      16820: { conqueredBy, name: 'Corrupted Vision',
        stats: ['30% increased Critical Hit Chance for Spells', '5% chance to Blind Enemies on Hit'] },
      28267: { conqueredBy, name: 'Forceful Energies',
        stats: ['10% increased Cast Speed', '+10% Surpassing chance to Pierce a target'] },
    });
  });

  it.each([
    ['黑暗狂信者', '远古要塞'], ['黑暗门徒', '远古坚堡'],
  ])('counts small passives once and scales %s with %s', (disciple, bastion) => {
    const build = wegame({
      33722: { stats: ['+5 [Intelligence|智慧]', '+3 贡品'] },
      2672: { stats: ['+5 贡品'] },
      55048: { name: '血肉牺牲', stats: ['+10 智慧'], grantedIntelligence: 10 },
      16820: { name: disciple, stats: ['贡品提高 20%'] },
      23078: { name: bastion, stats: ['每有 10 个贡品，能量护盾上限提高 4%'] },
    }, { conqueror: '阿曼娜姆', hashes: holyProtector });
    build.config.customMods = '+100 to maximum Energy Shield';
    for (const current of [build, roundTrip(build)]) {
      expect(current.tree.attributeOverrides).toEqual({ 33722: 'int' });
      expect(current.tree.nodeOverrides).toEqual({
        16820: { conqueredBy: abyssOwner, name: 'Disciple of Darkness', stats: ['20% increased Tribute'] },
        23078: { conqueredBy: abyssOwner, name: 'Ancient Bastion', stats: ['4% increased maximum Energy Shield per 10 Tribute'] },
      });
      // Eight ordinary smalls and two attribute choices give floor((40 + 6) * 1.2).
      const setup = runCalcSetup(current);
      expect(setup.db.getEvalContext().stats.Tribute).toBe(55);
      expect(setup.db.calcStat('LifeConvertToES').sources).toContainEqual(expect.objectContaining({
        source: 'Tree: Arcane Ascension', value: 2,
      }));
      expect(calculateBuild(current).defence).toMatchObject({ int: 20, energyShield: 148 });
    }
  });

  it.each([
    'Conquered Notable Passive Skills also grant +2 to Intelligence', '被抑制的核心天赋同时提供 +2 智慧',
  ])('strips the echoed Desecrated grant %s and keeps the Abyssal notable', grant => {
    const build = wegame({
      33722: { stats: ['+5 智慧\n+3 贡品'] },
      16820: { name: '无拘智慧', grantedIntelligence: 2, stats: ['每有 25 个贡品，+2 智慧', '+2 智慧', '+3 贡品'] },
    }, { conqueror: '阿曼娜姆', desecratedMods: [grant] });
    expect(build.tree.attributeOverrides).toEqual({ 33722: 'int' });
    expect(build.tree.nodeOverrides).toEqual({
      16820: { conqueredBy: abyssOwner, name: 'Unrestrained Intellect', stats: ['+2 to Intelligence per 25 Tribute'] },
    });
    expect(runCalcSetup(build).db.getEvalContext().stats.Tribute).toBe(18);
    // Two conquered notables get +2 each. The per-25 Tribute bonus is still dormant.
    expect(calculateBuild(build).defence.int).toBe(24);
  });

  it.each(POE2_TIMELESS_DESECRATED_PASSIVE_GRANTS)('round-trips $id from both official Chinese WeGame texts', grant => {
    const roll = (template: string) => template.replace('{0}', String(grant.max));
    const canonical = roll(grant.en);
    for (const language of ['zhCn', 'zhTw'] as const) {
      const localized = roll(grant[language]);
      const build = wegame({}, { conqueror: '阿曼娜姆', desecratedMods: [localized] });
      expect(buildToPobXml(build), localized).toContain(`{desecrated}${canonical}`);
      for (const current of [build, roundTrip(build)]) {
        const jewel = current.items[current.tree.socketedJewels![38615]!]!;
        expect(jewel.modLines?.filter(line => line.desecrated), localized).toEqual([
          { line: canonical, bucket: 'explicit', desecrated: true },
        ]);
      }
    }
  });

  it('omits vanilla echoes and preserves unresolved ascendancy, custom notable, and custom keystone overrides on loaded trees', () => {
    const native = getTreeForGame('poe2', '1_0').nodes[16820]!;
    const echo = { name: '勇者之心', stats: native.stats };
    expect(wegame({ 16820: echo }).tree.nodeOverrides).toBeUndefined();
    const unknown = { name: 'Custom', stats: ['+10 to maximum Mana'] };
    const ambiguous = { stats: ['Grants Skill: Into The Shadows'] };
    const build = wegame({
      16820: { name: '勇者之心', stats: native.statsZh }, 11312: ambiguous, 55048: unknown,
    }, { conqueror: '' });
    expect(build.tree.nodeOverrides).toEqual({ 11312: ambiguous, 55048: unknown });

    const customNotable = { name: 'Custom', stats: ['+100 to maximum Mana'] };
    const withCustomNotable = wegame({ 16820: customNotable }, { conqueror: '' });
    for (const current of [withCustomNotable, roundTrip(withCustomNotable)]) {
      expect(current.tree.nodeOverrides).toEqual({ 16820: customNotable });
      expect(calculateBuild(current).defence.mana).toBe(546);
    }

    const customPlusTribute = wegame({
      16820: { name: 'Custom', stats: ['+100 to maximum Mana', '+3 贡品'] },
    }, { conqueror: '' });
    for (const current of [customPlusTribute, roundTrip(customPlusTribute)]) {
      expect(current.tree.nodeOverrides).toEqual({ 16820: customNotable });
      expect(calculateBuild(current).defence.mana).toBe(546);
    }

    for (const partialOrFullEchoWithTribute of [
      [native.stats[0]!, '+3 贡品'],
      [...native.stats, '+5 贡品'],
    ]) {
      const echoed = wegame({
        16820: { name: '勇者之心', stats: partialOrFullEchoWithTribute },
      }, { conqueror: '' });
      for (const current of [echoed, roundTrip(echoed)]) {
        expect(current.tree.nodeOverrides).toBeUndefined();
        expect(runCalcSetup(current).db.getEvalContext().stats).toBeDefined();
        expect((runCalcSetup(current).db as unknown as { sum(type: string, name: string): number }).sum('INC', 'RecoupSpeed')).toBe(15);
      }
    }
  });

  it('drops conquered keystone echoes even when optional Timeless metadata has not loaded yet', () => {
    const saved = getTimelessJewelData('poe2');
    for (const withMetadata of [true, false]) {
      registerTimelessJewelData('poe2', withMetadata ? saved : null);
      let build: Build;
      try {
        build = wegame({
          55048: { name: '血肉牺牲', stats: ['+10 智慧'], grantedIntelligence: 10 },
        }, { conqueror: '阿曼娜姆' });
      } finally {
        registerTimelessJewelData('poe2', saved);
      }
      expect(build.tree.nodeOverrides).toBeUndefined();
      expect(build.tree.attributeOverrides).toBeUndefined();
      expect(calculateBuild(build).defence.int).toBe(15);
      delete build.tree.socketedJewels![38615];
      expect(calculateBuild(build).defence.int).toBe(15);
    }
  });

  it('preserves multi-stat custom small replacements while keeping multiline travel choices', () => {
    const customSmall = { name: 'Custom small', stats: ['+100 to maximum Mana', '+5 to Intelligence'] };
    const solo = wegame({ 2672: customSmall }, { conqueror: '' });
    expect(solo.tree.attributeOverrides).toBeUndefined();
    expect(solo.tree.nodeOverrides).toEqual({ 2672: customSmall });
    expect(calculateBuild(solo).defence).toMatchObject({ mana: 557, int: 20 });

    const combined = wegame({
      2672: customSmall,
      33722: { stats: ['+5 [Intelligence|智慧]', '+3 贡品'] },
    }, { conqueror: '' });
    for (const current of [combined, roundTrip(combined)]) {
      expect(current.tree.attributeOverrides).toEqual({ 33722: 'int' });
      expect(current.tree.nodeOverrides).toEqual({ 2672: customSmall });
      expect(calculateBuild(current).defence).toMatchObject({ mana: 567, int: 25 });
    }

    const travel = getTreeForGame('poe2', '1_0').nodes[33722]!;
    for (const [travelOv, conqueror] of [
      [{ grantedIntelligence: 5, stats: travel.stats }, ''],
      [{ id: 'generic_attribute_intelligence', stats: travel.statsZh }, ''],
      [{ grantedIntelligence: 5, stats: [...travel.stats, '+3 贡品'] }, '阿曼娜姆'],
    ] as Array<[WeGameSkillOverride, string]>) {
      const b = wegame({ 33722: travelOv }, { conqueror });
      for (const current of [b, roundTrip(b)]) {
        expect(current.tree.attributeOverrides).toEqual({ 33722: 'int' });
        expect(current.tree.nodeOverrides).toBeUndefined();
        expect(calculateBuild(current).defence).toMatchObject({ int: 20, mana: 452 });
      }
    }

    const multiAttrNonTravel = wegame({
      2672: { name: 'Custom', stats: ['+5 to Intelligence', '+8 to Strength'], grantedIntelligence: 5 },
    }, { conqueror: '' });
    for (const current of [multiAttrNonTravel, roundTrip(multiAttrNonTravel)]) {
      expect(current.tree.attributeOverrides).toBeUndefined();
      expect(current.tree.nodeOverrides).toEqual({
        2672: { name: 'Custom', stats: ['+5 to Intelligence', '+8 to Strength'] },
      });
      expect(calculateBuild(current).defence).toMatchObject({ int: 20, str: 15 });
    }
  });

  it('disambiguates cross-family Historic jewels across Weapon Sets 1 and 2 and preserves ambiguous same-family shared overrides', () => {
    const dualSocketPath = [
      ...path.filter(id => id !== 38615),
      19240, 46358, 30979, 44733, 1433, 31238, 48552, 44495, 23382, 59093,
      4140, 15801, 28580, 49694, 27980, 270, 56219, 52764,
    ];
    const buildDual = (secondJewel: { display_name: string; mod: string }) => parseWeGamePoe2Build({
      roleInfo: { role: { class_name: 'Witch', level: 90 } },
      talentTree: { talent_tree: {
        hashes: dualSocketPath,
        specialisations: { set1: [38615], set2: [17820] },
        skill_overrides: {
          16820: { name: '炽炎之地', stats: ['火焰伤害提高 40%', '+15 智慧'], grantedIntelligence: 15 },
        },
      } },
      jewels: { jewel_data: [
        {
          socket_id: 'PassiveJewel_' + POE2_V1_JEWEL_SLOTS.indexOf(38615),
          jewel: {
            display_name: '英雄的悲歌', name: '永恒珠宝', rarity: 3,
            mod_descriptions: [{ type: 0, values: ['纪念 100 件梅德维德世系值得传唱的事迹', '范围内的天赋被卡古兰抑制'] }],
          },
        },
        {
          socket_id: 'PassiveJewel_' + POE2_V1_JEWEL_SLOTS.indexOf(17820),
          jewel: {
            display_name: secondJewel.display_name, name: '永恒珠宝', rarity: 3,
            mod_descriptions: [{ type: 0, values: [secondJewel.mod] }],
          },
        },
      ] },
    });

    const crossFamily = buildDual({
      display_name: '不朽之恨',
      mod: '赞颂以阿曼娜姆之名亵渎的 100 个灵魂',
    });
    expect(crossFamily.tree.nodeOverrides?.[16820]?.conqueredBy).toBe(heroicOwner);
    expect(([1, 2, 3] as const).map(ws => calculateBuild({ ...crossFamily, activeWeaponSet: ws }).defence.int))
      .toEqual([30, 15, 15]);

    const sameFamily = buildDual({
      display_name: '英雄的悲歌',
      mod: '纪念 100 件沃拉娜世系值得传唱的事迹',
    });
    expect(sameFamily.tree.nodeOverrides?.[16820]?.conqueredBy).toBeUndefined();
    expect(([1, 2, 3] as const).map(ws => calculateBuild({ ...sameFamily, activeWeaponSet: ws }).defence.int))
      .toEqual([30, 30, 15]);
  });

  it('retains custom overrides and attribute choices before the tree loads', () => {
    const tree = getTreeForGame('poe2', '1_0');
    registerTreeData({ ...tree, nodes: {}, isOfficialFull: false });
    try {
      const custom = { name: 'Custom', stats: ['+10 to maximum Mana', '+5 to Intelligence'] };
      const build = wegame({ 16820: custom, 33722: { grantedIntelligence: 5 } }, { conqueror: '' });
      expect(build.tree.nodeOverrides).toEqual({ 16820: custom });
      expect(build.tree.attributeOverrides).toEqual({ 33722: 'int' });
    } finally {
      registerTreeData(tree);
    }
  });

  it.each([false, true])('tracks a set 2 socket while set 1 is active (also in hashes = %s)', shared => {
    const build = wegame({
      28267: { name: '炽炎之地', stats: ['火焰伤害提高 40%', '+15 智慧'], grantedIntelligence: 15 },
    }, { hashes: shared ? path : path.filter(id => id !== 38615), set2: true });
    expect(build.activeWeaponSet).toBe(1);
    expect(build.tree.nodeOverrides?.[28267]?.conqueredBy).toBe(heroicOwner);
    const current = roundTrip(build);
    expect(current.tree.nodeOverrides).toEqual(build.tree.nodeOverrides);
    expect(calculateBuild(current).defence.int).toBe(15);
    current.activeWeaponSet = 2;
    expect(calculateBuild(current).defence.int).toBe(30);
    const sockets = current.tree.socketedJewels!;
    const jewel = current.items[sockets[38615]!]!;
    delete jewel.rawText;
    for (const seed of ['200 songworthy deeds by the line of Medved', '100 songworthy deeds by the line of Vorana']) {
      jewel.explicits = ['Remembrancing ' + seed];
      expect(calculateBuild(current).defence.int).toBe(15);
    }
    jewel.explicits = ['Remembrancing 100 songworthy deeds by the line of Medved'];
    expect(calculateBuild(current).defence.int).toBe(30);
    delete sockets[38615];
    expect(calculateBuild(current).defence.int).toBe(15);
    expect(roundTrip(current).tree.nodeOverrides).toEqual(build.tree.nodeOverrides);
  });
});

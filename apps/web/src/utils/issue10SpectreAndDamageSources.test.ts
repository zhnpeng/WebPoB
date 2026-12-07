import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item } from '@webpob/core';
import {
  createSamplePoe1Build,
  getTreeForGame,
  hydrateCompactTree,
  registerBaseItems,
  registerClusterNotables,
  registerGemsData,
  registerTreeData,
  registerUniques,
  resolveTreeFileFromManifest,
  type CompactBaseItemsPayload,
  type CompactClusterNotablesPayload,
  type CompactGemsPayload,
  type CompactTreePayload,
  type CompactUniquesPayload,
  type DataManifest,
} from '@webpob/data';
import { Poe1SpectreBuffsPanel } from '../components/Poe1SpectreBuffsPanel';
import {
  buildPassiveNodeNameMap,
  classifyBreakdownSourceCategory,
  extractBreakdownSortValue,
  localizeBreakdownModType,
  localizeBreakdownSource,
  localizeBreakdownValue,
} from './breakdownSourceLabel';
import {
  getEffectivePoe1SpectreBuffStates,
  hasRaiseSpectreGem,
  searchPoe1SupportBuffSpectres,
  setPoe1SpectreBuffsMasterEnabled,
  togglePoe1SupportSpectreBuff,
} from './skillsDpsAndSpectre';

const DATA_DIR = path.resolve(import.meta.dirname, '../../public/data');
const ADMIRAL_ID = 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AdmiralHigh_';
const WARLORD_ID = 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/OakHigh';

beforeAll(() => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'manifest.json'), 'utf8'),
  ) as DataManifest;
  const g = manifest.games.poe1;
  const load = <T,>(file: string): T =>
    JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8')) as T;
  if (g.gems) registerGemsData('poe1', load<CompactGemsPayload>(g.gems));
  if (g.bases) registerBaseItems(load<CompactBaseItemsPayload>(g.bases));
  if (g.uniques) registerUniques(load<CompactUniquesPayload>(g.uniques));
  if (g.clusters) registerClusterNotables(load<CompactClusterNotablesPayload>(g.clusters));
  const treeFile = resolveTreeFileFromManifest(manifest, 'poe1', '3_30');
  if (treeFile) {
    registerTreeData(hydrateCompactTree(load<CompactTreePayload>(treeFile)));
  }
});

function makePoe1BuildWithRaiseSpectre(skillMinion?: string): Build {
  const base = createSamplePoe1Build();
  const spineBow: Item = {
    id: 'w1',
    name: 'Item',
    baseName: 'Spine Bow',
    rarity: 'RARE',
    slotType: 'Weapon 1',
    quality: 20,
    implicits: [],
    explicits: [],
  };
  const diamondRing: Item = {
    id: 'r2',
    name: 'Item',
    baseName: 'Diamond Ring',
    rarity: 'RARE',
    slotType: 'Ring 2',
    quality: 0,
    implicits: [],
    explicits: [],
  };
  const mediumCluster: Item = {
    id: 'cj1',
    name: 'Item',
    baseName: 'Medium Cluster Jewel',
    rarity: 'RARE',
    slotType: 'Any',
    quality: 0,
    implicits: [],
    explicits: [],
  };
  return {
    ...base,
    items: {
      ...base.items,
      w1: spineBow,
      r2: diamondRing,
      cj1: mediumCluster,
    },
    equipped: {
      ...base.equipped,
      'Weapon 1': 'w1',
      'Ring 2': 'r2',
    },
    tree: {
      ...base.tree,
      treeVersion: '3_30',
      socketedJewels: {
        ...base.tree.socketedJewels,
        33753: 'cj1',
      },
    },
    skills: [
      ...base.skills,
      {
        id: 'sg_spectre',
        label: 'Spectres',
        slot: 'Boots',
        enabled: true,
        gems: [
          {
            instanceId: 'g_rs_1',
            gemId: 'poe1_raisespectre',
            level: 20,
            quality: 20,
            enabled: true,
            ...(skillMinion ? { skillMinion } : {}),
          },
        ],
      },
    ],
    config: {
      ...base.config,
      rawInputs: {},
    },
  };
}

describe('Issue #10: PoE 1 Support Spectre independent toggles & localized damage breakdown provenance', () => {
  it('toggles multiple PoE 1 support Spectres independently on a single Raise Spectre gem and mutes imported skillMinion cleanly', () => {
    const b0 = makePoe1BuildWithRaiseSpectre();
    expect(hasRaiseSpectreGem(b0)).toEqual({ hasAny: true, hasEnabled: true });
    expect(getEffectivePoe1SpectreBuffStates(b0).enabledIds).toEqual([]);

    // Enable Perfect Naval Officer + Perfect Warlord simultaneously on one Raise Spectre gem
    const b1 = togglePoe1SupportSpectreBuff(b0, ADMIRAL_ID, true);
    const b2 = togglePoe1SupportSpectreBuff(b1, WARLORD_ID, true);
    expect(getEffectivePoe1SpectreBuffStates(b2).enabledIds).toEqual([ADMIRAL_ID, WARLORD_ID]);

    // Turn OFF Perfect Naval Officer independently -> only Perfect Warlord remains ON
    const b3 = togglePoe1SupportSpectreBuff(b2, ADMIRAL_ID, false);
    expect(getEffectivePoe1SpectreBuffStates(b3).enabledIds).toEqual([WARLORD_ID]);
    expect(b3.config.rawInputs?.disabledSpectreBuffs).toBeUndefined();

    // Master toggle OFF preserves selections while flipping masterEnabled
    const b4 = setPoe1SpectreBuffsMasterEnabled(b2, false);
    expect(getEffectivePoe1SpectreBuffStates(b4).masterEnabled).toBe(false);
    expect(getEffectivePoe1SpectreBuffStates(b4).enabledIds).toEqual([ADMIRAL_ID, WARLORD_ID]);

    // Imported build with gem.skillMinion = AdmiralHigh_ can mute Naval Officer without deleting the gem
    const imported = makePoe1BuildWithRaiseSpectre(ADMIRAL_ID);
    expect(getEffectivePoe1SpectreBuffStates(imported).enabledIds).toEqual([ADMIRAL_ID]);
    const muted = togglePoe1SupportSpectreBuff(imported, ADMIRAL_ID, false);
    expect(getEffectivePoe1SpectreBuffStates(muted).enabledIds).toEqual([]);
    expect(getEffectivePoe1SpectreBuffStates(muted).mutedIds).toEqual([ADMIRAL_ID]);
    const unmuted = togglePoe1SupportSpectreBuff(muted, ADMIRAL_ID, true);
    expect(getEffectivePoe1SpectreBuffStates(unmuted).enabledIds).toEqual([ADMIRAL_ID]);
    expect(getEffectivePoe1SpectreBuffStates(unmuted).mutedIds).toEqual([]);

    // Chinese & English search finds Perfect Naval Officer and Perfect Warlord
    expect(searchPoe1SupportBuffSpectres('海军军官', 'zh-CN')[0]?.id).toBe(ADMIRAL_ID);
    expect(searchPoe1SupportBuffSpectres('督军', 'zh-CN')[0]?.id).toBe(WARLORD_ID);
    expect(searchPoe1SupportBuffSpectres('Naval Officer', 'en')[0]?.id).toBe(ADMIRAL_ID);
  });

  it('SSR-renders Poe1SpectreBuffsPanel cleanly across zh-CN, zh-TW, and en without raw keys', () => {
    const build = togglePoe1SupportSpectreBuff(
      togglePoe1SupportSpectreBuff(makePoe1BuildWithRaiseSpectre(), ADMIRAL_ID, true),
      WARLORD_ID,
      true,
    );
    const noop = () => {};
    const htmlZh = renderToStaticMarkup(
      createElement(Poe1SpectreBuffsPanel, { build, locale: 'zh-CN', onTransformBuild: noop }),
    );
    expect(htmlZh).toContain('灵体光环 / 增益独立开关');
    expect(htmlZh).toContain('完美海军军官');
    expect(htmlZh).toContain('完美督军');
    expect(htmlZh).toContain('2 个已启用');
    expect(htmlZh).toContain('生效中');

    const htmlTw = renderToStaticMarkup(
      createElement(Poe1SpectreBuffsPanel, { build, locale: 'zh-TW', onTransformBuild: noop }),
    );
    expect(htmlTw).toContain('完美海軍軍官');
    expect(htmlTw).toContain('完美督軍');

    const htmlEn = renderToStaticMarkup(
      createElement(Poe1SpectreBuffsPanel, { build, locale: 'en', onTransformBuild: noop }),
    );
    expect(htmlEn).toContain('Perfect Naval Officer');
    expect(htmlEn).toContain('Perfect Warlord');
    expect(htmlEn).toContain('2 active');
  });

  it('localizes passive nodes, cluster notables/smalls, items, Abyssal sockets, Spectres, and conversion tags in zh-CN / zh-TW', () => {
    const build = makePoe1BuildWithRaiseSpectre();
    const tree = getTreeForGame('poe1', '3_30');
    const ctx = { build, tree, nodeNameMap: buildPassiveNodeNameMap(tree) };

    expect(localizeBreakdownSource('Tree: Aspect of the Lynx', 'zh-CN', 'poe1', ctx)).toBe('天赋: 山猫之灵');
    expect(localizeBreakdownSource('Cluster Notable (6910): Pressure Points', 'zh-CN', 'poe1', ctx)).toBe(
      '星团核心: 直攻要害',
    );
    expect(localizeBreakdownSource('Cluster Small (33753): Item', 'zh-CN', 'poe1', ctx)).toBe(
      '星团小点: 中型星团珠宝',
    );
    expect(localizeBreakdownSource('Item (Weapon 1): Item [Physical]', 'zh-CN', 'poe1', ctx)).toBe(
      '装备 (主手武器): 脊弓 [物理]',
    );
    expect(
      localizeBreakdownSource("Item (Ring 1): Kalandra's Touch → Item [Cold]", 'zh-CN', 'poe1', ctx),
    ).toBe('装备 (戒指 1): 卡兰德之触 → 宝钻戒指 [冰霜]');
    expect(
      localizeBreakdownSource('Socketed (Boots Abyssal Socket 1): Item [Physical]', 'zh-CN', 'poe1', ctx),
    ).toBe('插槽装备 (鞋子 深渊插槽 1) [物理]');
    expect(
      localizeBreakdownSource('Spectre: Precision (Perfect Naval Officer)', 'zh-CN', 'poe1', ctx),
    ).toBe('灵体: 精准 (完美海军军官)');
    expect(
      localizeBreakdownSource('Spectre: Vitality (Perfect Warlord)', 'zh-TW', 'poe1', ctx),
    ).toBe('幽魂: 活力 (完美督軍)');
    expect(
      localizeBreakdownSource('Aura/Buff: Hatred [Phys Extra Cold]', 'zh-CN', 'poe1', ctx),
    ).toBe('光环/增益: 憎恨 [物理额外冰霜]');
    expect(
      localizeBreakdownSource('Item (Gloves): Item [Phys → Cold]', 'zh-CN', 'poe1', ctx),
    ).toContain('[物理转冰霜]');
    expect(localizeBreakdownSource("Watcher's Eye (Precision)", 'zh-CN', 'poe1', ctx)).toBe(
      '守望之眼 (精准)',
    );
    expect(localizeBreakdownSource('Frenzy Charges (4)', 'zh-CN', 'poe1', ctx)).toBe('狂怒球 (4)');
    expect(localizeBreakdownSource('Flask (Flask 5): Sulphur Flask [Base]', 'zh-CN', 'poe1', ctx)).toBe(
      '药剂 (药剂 5): 硫磺药剂 [基础效果]',
    );
    expect(
      localizeBreakdownSource('Feathered Fletching (Projectile Speed)', 'zh-CN', 'poe1', ctx),
    ).toContain('投射物速度');
    expect(
      localizeBreakdownSource('Feathered Fletching (Projectile Speed)', 'zh-CN', 'poe1', ctx),
    ).not.toContain('Feathered Fletching');
    expect(localizeBreakdownValue('3.1 (0.1% Life)', 'zh-CN')).toBe('3.1 (0.1% 生命)');
    expect(localizeBreakdownValue('3.1 (0.1% Life)', 'en')).toBe('3.1 (0.1% Life)');

    expect(localizeBreakdownModType('MORE', 'zh-CN')).toBe('总增');
    expect(localizeBreakdownModType('MORE', 'zh-TW')).toBe('更多');
    expect(localizeBreakdownModType('INC', 'zh-CN')).toBe('提高');
    expect(localizeBreakdownModType('BASE', 'zh-CN')).toBe('基础');

    expect(classifyBreakdownSourceCategory('Item (Weapon 1): Item [Physical]')).toBe('gear');
    expect(classifyBreakdownSourceCategory('Tree: Aspect of the Lynx')).toBe('tree');
    expect(classifyBreakdownSourceCategory('Support: Elemental Damage with Attacks')).toBe('skills');
    expect(classifyBreakdownSourceCategory('Spectre: Precision (Perfect Naval Officer)')).toBe('auras');
    expect(classifyBreakdownSourceCategory('Flask (Flask 1): Diamond Flask')).toBe('config');

    expect(extractBreakdownSortValue({ type: 'BASE', value: '38–56 (→46–67)' })).toBeCloseTo(56.5, 1);
    expect(extractBreakdownSortValue({ type: 'MORE', value: 39 })).toBe(39);
  });
});

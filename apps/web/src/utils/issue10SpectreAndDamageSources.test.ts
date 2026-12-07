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
import { Poe1AnimateGuardianPanel } from '../components/Poe1AnimateGuardianPanel';
import {
  buildPassiveNodeNameMap,
  classifyBreakdownSourceCategory,
  extractBreakdownSortValue,
  localizeBreakdownModType,
  localizeBreakdownSource,
  localizeBreakdownValue,
} from './breakdownSourceLabel';
import {
  getEffectivePoe1AnimateGuardianState,
  getEffectivePoe1SpectreBuffStates,
  hasAnimateGuardianGem,
  hasRaiseSpectreGem,
  searchPoe1AnimateGuardianPresets,
  searchPoe1SupportBuffSpectres,
  setPoe1AnimateGuardianItemSet,
  setPoe1AnimateGuardianMasterEnabled,
  setPoe1SpectreBuffsMasterEnabled,
  togglePoe1AnimateGuardianPreset,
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

    // Non-Perfect variant (`GeofriLow`) preserves exact variant ID when muted and unmuted
    const geofriLowId = 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/GeofriLow';
    const importedLow = makePoe1BuildWithRaiseSpectre(geofriLowId);
    expect(getEffectivePoe1SpectreBuffStates(importedLow).enabledIds).toEqual([geofriLowId]);
    const mutedLow = togglePoe1SupportSpectreBuff(importedLow, geofriLowId, false);
    expect(getEffectivePoe1SpectreBuffStates(mutedLow).enabledIds).toEqual([]);
    expect(getEffectivePoe1SpectreBuffStates(mutedLow).mutedIds).toEqual([geofriLowId]);
    expect(mutedLow.config.rawInputs?.disabledSpectreBuffs).toContain('GeofriLow');

    // Bank-order preservation: muting bank slot 0 must NOT delete it from `spectreIds` or implicitly activate slot 1
    const bankedBuild: Build = {
      ...b0,
      config: {
        ...b0.config,
        rawInputs: { spectreIds: `${ADMIRAL_ID},${WARLORD_ID}` },
      },
    };
    expect(getEffectivePoe1SpectreBuffStates(bankedBuild).enabledIds).toEqual([ADMIRAL_ID]);
    const mutedBank0 = togglePoe1SupportSpectreBuff(bankedBuild, ADMIRAL_ID, false);
    expect(mutedBank0.config.rawInputs?.spectreIds).toBe(`${ADMIRAL_ID},${WARLORD_ID}`);
    expect(getEffectivePoe1SpectreBuffStates(mutedBank0).enabledIds).toEqual([]);
    expect(getEffectivePoe1SpectreBuffStates(mutedBank0).mutedIds).toEqual([ADMIRAL_ID]);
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
    expect(
      localizeBreakdownSource('Custom Mod (Life Recovery Rate)', 'zh-CN', 'poe1', ctx),
    ).toBe('自定义词缀（生命回复速率）');
    expect(localizeBreakdownSource('Animate Guardian: Kingmaker', 'zh-CN', 'poe1', ctx)).toBe(
      '幻化守卫: 王者之刃',
    );
    expect(
      localizeBreakdownSource('Animate Guardian: Legacy of Fury (Scorched)', 'zh-CN', 'poe1', ctx),
    ).toBe('幻化守卫: 愤恨遗产（烧灼）');
    expect(
      localizeBreakdownSource('Animate Guardian: Eldritch Gloves (Cold Exposure)', 'zh-CN', 'poe1', ctx),
    ).toBe('幻化守卫: 古灵手套（冰霜曝露）');
    expect(
      localizeBreakdownSource('Animate Guardian: Influence Helmet (-9% Cold Res)', 'zh-CN', 'poe1', ctx),
    ).toBe('幻化守卫: 势力头盔（-9% 冰霜抗性）');
    expect(classifyBreakdownSourceCategory('Animate Guardian: Kingmaker')).toBe('auras');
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

  it('Issue #11: toggles PoE 1 Animate Guardian presets with slot-exclusive swap, Eldritch glove coexistence, ItemSet binding & trilingual SSR', () => {
    const base = makePoe1BuildWithRaiseSpectre();
    const withAg: Build = {
      ...base,
      itemSets: [
        { id: '1', title: 'Player', equipped: base.equipped },
        { id: '2', title: 'AG Gear', equipped: {} },
      ],
      activeItemSetIndex: 0,
      skills: [
        ...base.skills,
        {
          id: 'sg_ag',
          label: 'Animate Guardian',
          slot: 'Boots',
          enabled: true,
          gems: [{ instanceId: 'g_ag_1', gemId: 'poe1_animateguardian', level: 21, quality: 20, enabled: true }],
        },
      ],
    };

    expect(hasAnimateGuardianGem(withAg)).toEqual({ hasAny: true, hasEnabled: true });
    expect(getEffectivePoe1AnimateGuardianState(withAg).activePresetIds).toEqual([]);

    // Equip Kingmaker + Crown of the Tyrant Green + Intimidate Gloves + Cold Exposure Gloves (both glove groups coexist!)
    let b = togglePoe1AnimateGuardianPreset(withAg, 'kingmaker', true);
    b = togglePoe1AnimateGuardianPreset(b, 'crown_of_the_tyrant_green', true);
    b = togglePoe1AnimateGuardianPreset(b, 'gloves_intimidate', true);
    b = togglePoe1AnimateGuardianPreset(b, 'gloves_cold_exposure', true);
    expect(getEffectivePoe1AnimateGuardianState(b).activePresetIds).toEqual([
      'kingmaker',
      'crown_of_the_tyrant_green',
      'gloves_intimidate',
      'gloves_cold_exposure',
    ]);

    // Switching Weapon to Dying Breath replaces Kingmaker cleanly while keeping other slots intact
    const swapped = togglePoe1AnimateGuardianPreset(b, 'dying_breath', true);
    expect(getEffectivePoe1AnimateGuardianState(swapped).activePresetIds).toEqual([
      'crown_of_the_tyrant_green',
      'gloves_intimidate',
      'gloves_cold_exposure',
      'dying_breath',
    ]);

    // Turning OFF Dying Breath removes only Dying Breath
    const removed = togglePoe1AnimateGuardianPreset(swapped, 'dying_breath', false);
    expect(getEffectivePoe1AnimateGuardianState(removed).activePresetIds).toEqual([
      'crown_of_the_tyrant_green',
      'gloves_intimidate',
      'gloves_cold_exposure',
    ]);

    // Physical Unique Gloves conflict: Asenath's Gentle Touch replaces BOTH Intimidate & Eldritch Exposure, and vice-versa
    const withAsenath = togglePoe1AnimateGuardianPreset(b, 'asenaths_gentle_touch', true);
    expect(getEffectivePoe1AnimateGuardianState(withAsenath).activePresetIds).toEqual([
      'kingmaker',
      'crown_of_the_tyrant_green',
      'asenaths_gentle_touch',
    ]);
    const backToExposure = togglePoe1AnimateGuardianPreset(withAsenath, 'gloves_cold_exposure', true);
    expect(getEffectivePoe1AnimateGuardianState(backToExposure).activePresetIds).toEqual([
      'kingmaker',
      'crown_of_the_tyrant_green',
      'gloves_cold_exposure',
    ]);

    // Master toggle & ItemSet binding + physical slot override tracking & weapon-swap parity
    const masterOff = setPoe1AnimateGuardianMasterEnabled(b, false);
    expect(getEffectivePoe1AnimateGuardianState(masterOff).masterEnabled).toBe(false);
    const bound = setPoe1AnimateGuardianItemSet(b, '2');
    expect(getEffectivePoe1AnimateGuardianState(bound).boundItemSetId).toBe('2');

    // Bound ItemSet 2 with a rare Helmet overrides Crown of the Tyrant preset in both state summary & SSR count badge!
    const rareAgHelm: Item = {
      id: 'ag_rare_helm',
      name: 'Plain Rare Helm',
      baseName: 'Hubris Circlet',
      rarity: 'RARE',
      slotType: 'Helmet',
      quality: 0,
      implicits: [],
      explicits: ['+100 to maximum Life'],
    };
    const boundWithRareHelm: Build = {
      ...bound,
      items: { ...bound.items, ag_rare_helm: rareAgHelm },
      itemSets: [
        { id: '1', title: 'Player', equipped: bound.equipped },
        { id: '2', title: 'AG Gear', equipped: { Helmet: 'ag_rare_helm' } },
      ],
    };
    const overrideState = getEffectivePoe1AnimateGuardianState(boundWithRareHelm);
    expect(overrideState.overriddenPresetIds).toEqual(['crown_of_the_tyrant_green']);
    expect(overrideState.effectivePresetIds).toEqual(['kingmaker', 'gloves_intimidate', 'gloves_cold_exposure']);
    const htmlOverride = renderToStaticMarkup(
      createElement(Poe1AnimateGuardianPanel, { build: boundWithRareHelm, locale: 'zh-CN', onTransformBuild: () => {} }),
    );
    // 3 effective presets + 1 bound item = 4 (NOT 5!) and renders explicit override pill
    expect(htmlOverride).toContain('4 件生效');
    expect(htmlOverride).toContain('装备组覆盖');

    // Weapon-swap parity: an AG gem in an inactive weapon swap is ignored in favor of active-set gem
    const swapParityBuild: Build = {
      ...withAg,
      activeWeaponSet: 1,
      skills: [
        {
          id: 'sg_ag_swap',
          label: 'Swap AG',
          slot: 'Weapon 1 Swap',
          enabled: true,
          gems: [{ instanceId: 'g_ag_swap', gemId: 'poe1_animateguardian', level: 20, quality: 0, enabled: true, skillMinionItemSet: '2' }],
        },
        ...withAg.skills,
      ],
    };
    expect(getEffectivePoe1AnimateGuardianState(swapParityBuild).boundItemSetId).toBeUndefined();

    // Bilingual search (including alternate CN names like 垂死之息 / 狂怒遗产)
    expect(searchPoe1AnimateGuardianPresets('王者之刃', 'all', 'zh-CN')[0]?.id).toBe('kingmaker');
    expect(searchPoe1AnimateGuardianPresets('垂死之息', 'all', 'zh-CN')[0]?.id).toBe('dying_breath');
    expect(searchPoe1AnimateGuardianPresets('狂怒遗产', 'all', 'zh-CN')[0]?.id).toBe('legacy_of_fury');
    expect(searchPoe1AnimateGuardianPresets('Tyrant', 'helmet', 'en').length).toBe(4);

    // Trilingual SSR rendering
    const noop = () => {};
    const htmlZh = renderToStaticMarkup(
      createElement(Poe1AnimateGuardianPanel, { build: b, locale: 'zh-CN', onTransformBuild: noop }),
    );
    expect(htmlZh).toContain('幻化守卫（AG）装备与光环加成');
    expect(htmlZh).toContain('王者之刃');
    expect(htmlZh).toContain('暴君王冠（绿槽 · 冰霜点伤）');
    expect(htmlZh).toContain('4 件生效');

    const htmlTw = renderToStaticMarkup(
      createElement(Poe1AnimateGuardianPanel, { build: b, locale: 'zh-TW', onTransformBuild: noop }),
    );
    expect(htmlTw).toContain('幻化守衛（AG）裝備與光環加成');
    expect(htmlTw).toContain('暴君王冠（綠槽 · 冰冷點傷）');

    const htmlEn = renderToStaticMarkup(
      createElement(Poe1AnimateGuardianPanel, { build: b, locale: 'en', onTransformBuild: noop }),
    );
    expect(htmlEn).toContain('Animate Guardian Gear &amp; Buffs');
    expect(htmlEn).toContain('Kingmaker');
    expect(htmlEn).toContain('4 equipped');
  });
});

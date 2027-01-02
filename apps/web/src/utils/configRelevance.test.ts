import { readFileSync } from 'node:fs';
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Locale } from '@webpob/core';
import {
  createEmptyBuild,
  createSamplePoe2Build,
  getGemById,
  getSampleBuild,
  getTreeForGame,
  hydrateCompactTree,
  registerGemsData,
  registerPoe2RunesData,
  registerTreeData,
  type CompactGemsPayload,
  type CompactTreePayload,
} from '@webpob/data';
import { calculateBuild } from '@webpob/calc';
import { ConfigTab } from '../components/ConfigTab';
import {
  analyzeConfigRelevance,
  clampPoe2CriticalWeaknessStacks,
  getEffectiveFesteringWoundsStacks,
  matchesConfigSearchQuery,
  supportsFesteringWounds,
} from './configRelevance';
import { getJewelTransparencyHint } from './jewelHints';
import { getGemDefaultMaxStages } from './combatControls';

const mockStore = vi.hoisted(() => ({
  locale: 'zh-CN' as Locale,
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  updateConfig: vi.fn(),
  setBuildMeta: vi.fn(),
  transformBuild: vi.fn(),
}));

vi.mock('../store/useWebPobStore', () => ({
  useWebPobStore: () => mockStore,
}));

function findInputByTestId(node: ReactNode, testId: string): Record<string, unknown> | undefined {
  if (Array.isArray(node)) return node.map((child) => findInputByTestId(child, testId)).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return node.props['data-testid'] === testId
    ? node.props
    : findInputByTestId(node.props.children as ReactNode, testId);
}

describe('Smart Config combat signals', () => {
  it.each(['Engraved Knife', 'Obsidian Dagger', 'Moon Dagger', '伏击', '伏擊', '隐匿', '隱匿', '月神加持'])(
    'surfaces Stealth for %s and keeps an explicit false override visible', (name) => {
      const build = createEmptyBuild('poe2');
      const control = () => analyzeConfigRelevance(build).byId.conditionInStealth;
      expect(control()?.visible).toBe(false);
      build.items.dagger = {
        id: 'dagger', name, baseName: 'Dagger', rarity: 'NORMAL', slotType: 'Weapon 1',
        quality: 0, implicits: [], explicits: [],
      };
      build.equipped['Weapon 1'] = 'dagger';
      expect(control()).toMatchObject({ visible: true, labelEn: 'Are you in Stealth?',
        labelZhCn: '是否处于隐匿状态', labelZhTw: '是否處於隱匿狀態' });
      delete build.equipped['Weapon 1'];
      build.config.rawInputs = { conditionInStealth: false };
      expect(control()).toMatchObject({ visible: true, isCustomized: true });
      expect(analyzeConfigRelevance(createEmptyBuild('poe1')).byId.conditionInStealth).toBeUndefined();
    },
  );
  it.each([['en', 'Are you in Stealth?'], ['zh-CN', '是否处于隐匿状态'], ['zh-TW', '是否處於隱匿狀態']] as const)(
    'renders the %s Stealth checkbox and writes both config fields', (locale, label) => {
      const build = createEmptyBuild('poe2');
      build.config.rawInputs = { conditionInStealth: true, enemyDistance: 15 };
      mockStore.build = build;
      mockStore.locale = locale;
      mockStore.calc = calculateBuild(build);
      let rendered: ReactNode;
      function Probe() { rendered = ConfigTab(); return rendered; }
      expect(renderToStaticMarkup(createElement(Probe))).toContain(label);
      const checkbox = findInputByTestId(rendered, 'config-conditionInStealth')!;
      expect(checkbox.checked).toBe(true);
      (checkbox.onChange as (event: unknown) => void)({ target: { checked: false } });
      expect(mockStore.updateConfig).toHaveBeenLastCalledWith({ conditionInStealth: false,
        rawInputs: { conditionInStealth: false, enemyDistance: 15 } });
    },
  );
  it('shows Leylines only for an enabled gem, the selected Forge grant, or a saved override', () => {
    const build = createEmptyBuild('poe2');
    const control = () => analyzeConfigRelevance(build, null, { relevantOnly: true }).byId.onLeyline;
    expect(control()).toMatchObject({ relevant: false, visible: false, labelEn: 'Are you on a Leyline?',
      labelZhCn: '是否站在地脉上', labelZhTw: '是否站在地脈上' });
    expect(analyzeConfigRelevance(createEmptyBuild('poe1')).byId.onLeyline).toBeUndefined();
    const group = { id: 'ley', label: '', enabled: true, gems: [
      { instanceId: 'gem', gemId: 'poe2_leylines', level: 20, quality: 0, enabled: true },
    ] };
    build.skills = [group];
    for (const gemId of ['poe2_leylines', 'LeylinesPlayer', 'SkillGemLeylines']) {
      group.gems[0]!.gemId = gemId;
      expect(control()).toMatchObject({ mechanicallyRelevant: true, visible: true });
    }
    Object.assign(group.gems[0]!, { gemId: '', nameSpec: 'Leylines' });
    expect(control()?.visible).toBe(true);
    group.gems[0]!.enabled = false;
    expect(control()?.visible).toBe(false);
    group.gems[0]!.enabled = true;
    group.enabled = false;
    expect(control()?.visible).toBe(false);
    build.tree.masteryEffects[15622] = '53147';
    expect(control()?.visible).toBe(false);
    build.tree.allocatedNodeIds = [15622];
    expect(control()).toMatchObject({ mechanicallyRelevant: true, visible: true });
    build.tree.allocatedNodeIds = [];
    build.tree.weaponSet3NodeIds = [15622];
    expect(control()).toMatchObject({ mechanicallyRelevant: true, visible: true });
    build.tree.masteryEffects[15622] = '51605';
    expect(control()?.visible).toBe(false);
    build.config.rawInputs = { onLeyline: true };
    expect(control()).toMatchObject({ mechanicallyRelevant: false, isCustomized: true, visible: true });
  });

  it.each([['en', 'Are you on a Leyline?'], ['zh-CN', '是否站在地脉上'], ['zh-TW', '是否站在地脈上']] as const)(
    'renders and updates the %s Leylines checkbox', (locale, label) => {
      const build = createEmptyBuild('poe2');
      build.config.rawInputs = { onLeyline: true, enemyDistance: 15 };
      mockStore.build = build;
      mockStore.locale = locale;
      mockStore.calc = calculateBuild(build);
      let rendered: ReactNode;
      function Probe() { rendered = ConfigTab(); return rendered; }
      expect(renderToStaticMarkup(createElement(Probe))).toContain(label);
      const checkbox = findInputByTestId(rendered, 'config-onLeyline')!;
      expect(checkbox.checked).toBe(true);
      (checkbox.onChange as (event: unknown) => void)({ target: { checked: false } });
      const transform = mockStore.transformBuild.mock.lastCall![0] as (cur: Build) => Build;
      expect(transform(build).config.rawInputs).toEqual({ onLeyline: false, enemyDistance: 15 });
    });

  it('detects Sacrifice of Blood on an allocated keystone conquered by a raw-only Tecrod jewel', () => {
    const tree = hydrateCompactTree(JSON.parse(readFileSync(new URL('../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8')));
    const previousTree = getTreeForGame('poe2', tree.version);
    registerTreeData({ ...tree, isOfficialFull: false });
    try {
      const build = createEmptyBuild('poe2');
      build.tree.treeVersion = tree.version;
      build.tree.allocatedNodeIds = [38615];
      build.tree.socketedJewels = { 38615: 'timeless' };
      build.tree.nodeOverrides = {};
      build.items.timeless = {
        id: 'timeless', name: 'Undying Hate', baseName: 'Timeless Jewel', rarity: 'UNIQUE', slotType: 'Any', quality: 0,
        implicits: [], explicits: [],
        rawText: [
          'Rarity: UNIQUE', 'Undying Hate', 'Timeless Jewel', 'Implicits: 0',
          'Glorifying the defilement of 100 souls in tribute to Tecrod',
          'Passives in radius are Conquered by the Abyssals',
        ].join('\n'),
      };
      const analyze = () => analyzeConfigRelevance(build, null, { relevantOnly: true }).byId;
      expect(analyze().multiplierLifeSpentRecently).toMatchObject({ relevant: false, visible: false });
      build.tree.allocatedNodeIds.push(55048); // Pain Attunement
      expect(analyze().multiplierLifeSpentRecently).toMatchObject({ relevant: true, visible: true, isCustomized: false });
      expect(analyze().conditionLowLife).toMatchObject({ relevant: false });
    } finally {
      registerTreeData(previousTree);
    }
  });

  it('uses Weapon Set 2 skills, jewels and passives while Weapon Set 1 is active', () => {
    const build = createEmptyBuild('poe2');
    build.activeWeaponSet = 1;
    build.tree.weaponSet2NodeIds = [61419, 64031, 57141];
    build.tree.masteryEffects[57141] = '58379';
    build.tree.socketedJewels = { 61419: 'swap-jewel' };
    build.items['swap-jewel'] = {
      id: 'swap-jewel', name: 'Jewel', nameZhTw: '恍惚', baseName: 'Sapphire', rarity: 'RARE', slotType: 'Any', quality: 0,
      implicits: [],
      explicits: ['Gain Rage on Hit', 'Intimidate and Unnerve Enemies on Hit', 'Point Blank', 'Gain Rage for each Pierced Enemy', 'Pin Enemies on Hit'],
    };
    build.mainSkillGroupId = 'main';
    const skillGroup = (id: string, gemIds: string[]): Build['skills'][number] => ({
      id, label: '', enabled: true, weaponSets: [2],
      gems: gemIds.map(gemId => ({ gemId, instanceId: gemId, level: 1, quality: 0, enabled: true })),
    });
    const swapAttack = skillGroup('swap-attack', ['poe2_ice_strike']);
    const swapSpell = skillGroup('swap-spell', ['poe2_spark']);
    const swapGrenade = skillGroup('swap-grenade', ['poe2_explosivegrenade', 'poe2_adhesivegrenadessupporttwo']);
    build.skills = [swapAttack, swapSpell, swapGrenade];
    const analyze = () => analyzeConfigRelevance(build, null, { relevantOnly: true }).byId;
    const skillControls = ['rage', 'enemyIntimidated', 'enemyUnnerved', 'enemyDistance',
      'enemyColdExposure', 'enemyLightningExposure', 'adhesiveGrenadesStationary'];
    const jewelControls = ['multiplierPiercedCount', 'enemyPinned', 'enemyDazed'];
    for (const id of [...skillControls, ...jewelControls, 'Unbound', 'multiplierPoisonsConverted']) {
      expect(analyze()[id], id).toMatchObject({ relevant: true, visible: true });
    }
    swapAttack.gems[0]!.enabled = false;
    expect(analyze().rage?.visible).toBe(false);
    for (const group of build.skills) group.enabled = false;
    for (const id of skillControls) expect(analyze()[id]?.visible, id).toBe(false);
    for (const id of jewelControls) expect(analyze()[id]?.visible, id).toBe(true);
    build.tree.weaponSet2NodeIds = [];
    for (const id of jewelControls) expect(analyze()[id]?.visible, id).toBe(false);
  });

  it.each([
    ['Inflict Fire Exposure on Hit\n20% increased Cold Damage', [true, false, false]],
    ['使敌人受到冰霜曝光', [false, true, false]],
    ['施加閃電曝曬', [false, false, true]],
    ['Inflict Elemental Exposure', [true, true, true]],
    ['Frost Bomb', [true, true, true]],
    ['Primal Strikes', [true, true, true]],
  ] as const)('detects the elements of %s without damage data', (mod, expected) => {
    const build = createEmptyBuild('poe2');
    build.skills = [];
    build.config.customMods = mod;
    const { byId } = analyzeConfigRelevance(build);
    expect(['enemyFireExposure', 'enemyColdExposure', 'enemyLightningExposure'].map(id => byId[id]?.visible)).toEqual(expected);
  });

  it.each(['自定义词条', 'customMods', '自訂詞條', '粘贴', '貼上'])('finds Custom Modifiers via %s', searchQuery => {
    for (const game of ['poe1', 'poe2'] as const) {
      const relevance = analyzeConfigRelevance(createEmptyBuild(game), null, { searchQuery, relevantOnly: true });
      expect(relevance.byId.customMods).toMatchObject({ matchesSearch: true, visible: true });
      expect(relevance.sections.custom.visible).toBe(true);
    }
  });

  it('preserves edits above PoE 2 UI hints and writes integer counts and booleans', () => {
    const build = createEmptyBuild('poe2');
    build.config.rawInputs = {
      multiplierLifeSpentRecently: 200000, skillPierceCount: 5, conditionEnemyPinned: true, conditionEnemyDazed: true,
    };
    mockStore.build = build;
    mockStore.calc = calculateBuild(build);
    mockStore.locale = 'zh-TW';
    let rendered: ReactNode;
    function Probe() { rendered = ConfigTab(); return rendered; }
    const html = renderToStaticMarkup(createElement(Probe));
    for (const label of ['近期消耗的生命（過去 4 秒）', '投射物已穿透敵人數', '敵人處於定身狀態', '敵人處於恍惚狀態']) {
      expect(html).toContain(label);
    }
    expect(findInputByTestId(rendered, 'config-custom-mods-section')).toBeDefined();
    const checkEdit = (id: string, key: string, target: { checked?: boolean; value?: string }, expected: number | boolean) => {
      const control = findInputByTestId(rendered, 'config-poe2-' + id);
      expect(control).toBeDefined();
      (control!.onChange as (event: unknown) => void)({ target });
      const transform = mockStore.transformBuild.mock.lastCall![0] as (cur: Build) => Build;
      expect(transform(build).config.rawInputs).toEqual({ ...build.config.rawInputs, [key]: expected });
    };
    expect(findInputByTestId(rendered, 'config-poe2-life-spent-recently')).toMatchObject({ value: 200000, max: undefined });
    checkEdit('life-spent-recently', 'multiplierLifeSpentRecently', { value: '200001' }, 200001);
    checkEdit('pierced-count', 'skillPierceCount', { value: '51' }, 51);
    checkEdit('pierced-count', 'skillPierceCount', { value: '7.9' }, 7);
    checkEdit('life-spent-recently', 'multiplierLifeSpentRecently', { value: '-1' }, 0);
    checkEdit('enemy-pinned', 'conditionEnemyPinned', { checked: false }, false);
    checkEdit('enemy-dazed', 'conditionEnemyDazed', { checked: false }, false);
    const drillneckBuild = createEmptyBuild('poe2');
    drillneckBuild.items.quiver = {
      id: 'quiver', name: 'Drillneck', baseName: 'Penetrating Quiver', slotType: 'Weapon 2',
      rarity: 'UNIQUE', quality: 0, implicits: ['+100% Surpassing chance to Pierce a target'],
      explicits: ['Projectiles deal 64% increased Damage with Hits for each time they have Pierced'],
    };
    drillneckBuild.equipped['Weapon 2'] = 'quiver';
    expect(analyzeConfigRelevance(drillneckBuild, null, { relevantOnly: true }).byId.multiplierPiercedCount?.visible).toBe(true);
    const poe1 = analyzeConfigRelevance({ ...build, game: 'poe1' }, null, { relevantOnly: false });
    for (const id of ['multiplierLifeSpentRecently', 'multiplierPiercedCount']) {
      expect(poe1.byId[id]).toMatchObject({ isCustomized: true, visible: true });
    }
    for (const id of ['enemyPinned', 'enemyDazed']) {
      expect(poe1.byId[id], id).toBeUndefined();
    }
  });
});

describe.each(['poe1', 'poe2'] as const)('%s numeric controls', game => {
  it('shows a disabled Blood Charges override and retains it on re-enable', () => {
    const build = createEmptyBuild(game);
    build.config.rawInputs = { overrideBloodCharges: 9, useBloodCharges: false };
    mockStore.build = build;
    mockStore.calc = calculateBuild(build);
    mockStore.locale = 'en';
    let rendered: ReactNode;
    function Probe() { rendered = ConfigTab(); return rendered; }
    renderToStaticMarkup(createElement(Probe));
    expect(findInputByTestId(rendered, 'config-overrideBloodCharges')).toMatchObject({ disabled: true, value: 9 });
    const toggle = findInputByTestId(rendered, 'config-useBloodCharges')!;
    expect(toggle.checked).toBe(false);
    (toggle.onChange as (event: unknown) => void)({ target: { checked: true } });
    const transform = mockStore.transformBuild.mock.lastCall![0] as (cur: Build) => Build;
    expect(transform(build).config.rawInputs).toEqual({ overrideBloodCharges: 9, useBloodCharges: true });
  });

  it('detects stored overrides through aliases, including disabled or zero values', () => {
    const build = createEmptyBuild(game);
    build.config.rawInputs = { multiplierBloodCharges: 0, useBloodCharges: false, multiplierEnemyPiercedCount: 3,
      multiplierEnemyPresenceSeconds: 6, multiplierValourStacks: 7, rageCount: 9, multiplierWitheredStackCount: 4 };
    const { byId } = analyzeConfigRelevance(build);
    for (const id of ['overrideBloodCharges', 'multiplierPiercedCount', 'enemyMultiplierEnemyPresenceSeconds',
      'bannerValour', 'rage', 'witheredStacks']) {
      expect(byId[id], id).toMatchObject({ isCustomized: true, visible: true });
    }
  });
});

describe('PoE 2 rotation control relevance', () => {
  it.each(['Greentusk', '翠绿獠牙', '翠綠獠牙', '招架'])('surfaces Parried with %s gear', name => {
    const build = createEmptyBuild('poe2');
    build.items.buckler = {
      id: 'buckler', name, baseName: 'Shield', slotType: 'Weapon 2',
      rarity: 'UNIQUE', quality: 0, implicits: [], explicits: [],
    };
    expect(analyzeConfigRelevance(build).byId.parryActive).toMatchObject({ visible: false });
    build.equipped['Weapon 2'] = 'buckler';
    expect(analyzeConfigRelevance(build, null, { searchQuery: '被招架' }).byId.parryActive)
      .toMatchObject({ relevant: true, visible: true, isCustomized: false });
  });

  it.each(['Retreat III', 'dealt a Melee Hit', '近期使用近战攻击击中过敌人', '近期使用近戰攻擊擊中過敵人'])
  ('surfaces the melee hit condition for %s', line => {
    const build = createEmptyBuild('poe2');
    build.config.customMods = line;
    expect(analyzeConfigRelevance(build, null, { searchQuery: 'hit melee recently' }).byId.conditionHitMeleeRecently)
      .toMatchObject({ section: 'combat', relevant: true, visible: true, isCustomized: false });
  });

  it.each(['Spiral Volley', 'poe2_spiralvolley', '螺旋齐射', '螺旋齊射'])
  ('surfaces Frenzy Charges for enabled %s gems', identity => {
    const build = createEmptyBuild('poe2');
    const gem = { instanceId: 'gem', gemId: identity, level: 1, quality: 0, enabled: true };
    build.skills = [{ id: 'group', label: '', enabled: true, gems: [gem] }];
    expect(analyzeConfigRelevance(build, null, { searchQuery: 'spiral volley' }).byId.frenzyCharges)
      .toMatchObject({ relevant: true, visible: true });
    gem.enabled = false;
    expect(analyzeConfigRelevance(build).byId.frenzyCharges).toMatchObject({ visible: false });
  });

  it('detects Frenzy consumption only in PoE 2 and keeps enabled raw rotation settings visible', () => {
    const build = createEmptyBuild('poe2');
    build.config.customMods = 'Consumes Frenzy to fire an additional arrow';
    build.config.rawInputs = { parryActive: true, conditionHitMeleeRecently: true };
    const { byId } = analyzeConfigRelevance(build);
    expect(byId.frenzyCharges).toMatchObject({ relevant: true, visible: true });
    for (const id of ['parryActive', 'conditionHitMeleeRecently']) {
      expect(byId[id]).toMatchObject({ isCustomized: true, visible: true });
    }
    const poe1 = analyzeConfigRelevance({ ...build, game: 'poe1' });
    expect(poe1.byId.parryActive).toBeUndefined();
    expect(poe1.byId.conditionHitMeleeRecently).toBeUndefined();
    expect(poe1.byId.frenzyCharges).toMatchObject({ visible: false });
  });
});

describe('PoE 2 ascendancy skill controls (#2983, #3036)', () => {
  it.each([
    ['Unbound', 'poe2_ascendancyunboundavatar', 'Unbound Avatar'],
    ['multiplierPoisonsConverted', 'poe2_ascendancypoisonousconcoction', 'Acidic Concoction'],
  ] as const)('detects %s by skill ID or display name', (key, id, name) => {
    const build = createEmptyBuild('poe2');
    expect(analyzeConfigRelevance(build).byId[key]?.relevant).toBe(false);
    expect(analyzeConfigRelevance(createEmptyBuild('poe1')).byId[key]).toBeUndefined();
    for (const identity of [{ gemId: id }, { gemId: 'unknown', nameSpec: name }]) {
      build.skills = [{ id: 'skill', label: '', enabled: true, gems: [
        { instanceId: 'gem', level: 1, quality: 0, enabled: true, ...identity },
      ] }];
      expect(analyzeConfigRelevance(build, null, { relevantOnly: true, searchQuery: name }).byId[key]?.visible).toBe(true);
      build.skills[0]!.enabled = false;
      expect(analyzeConfigRelevance(build).byId[key]?.relevant).toBe(false);
    }
  });

  it.each([
    ['en', 'Are you Unbound? (Unbound Avatar)', 'Poisons Converted (Acidic Concoction)'],
    ['zh-CN', '不羁化身生效（无缚状态）', '酸性灵药转化的中毒层数'],
    ['zh-TW', '無縛化身生效（無縛狀態）', '酸性靈藥轉化的中毒層數'],
  ] as const)('shows passive grants in %s and writes typed raw inputs', (locale, unbound, poisons) => {
    const build = createEmptyBuild('poe2');
    build.tree.allocatedNodeIds.push(64031, 57141);
    expect(analyzeConfigRelevance(build).byId.multiplierPoisonsConverted?.relevant).toBe(false);
    build.tree.masteryEffects[57141] = '58379';
    mockStore.build = build;
    mockStore.locale = locale;
    mockStore.calc = calculateBuild(build);
    let rendered: ReactNode;
    function Probe() { rendered = ConfigTab(); return rendered; }
    const html = renderToStaticMarkup(createElement(Probe));
    expect(html).toContain(unbound);
    expect(html).toContain(poisons);
    const apply = (key: string, target: Record<string, unknown>) => {
      const control = findInputByTestId(rendered, 'config-' + key)!;
      (control.onChange as (event: unknown) => void)({ target });
      const transform = mockStore.transformBuild.mock.lastCall![0] as (cur: Build) => Build;
      return transform(build).config.rawInputs?.[key];
    };
    expect(apply('Unbound', { checked: true })).toBe(true);
    expect(apply('multiplierPoisonsConverted', { value: '4.7' })).toBe(4);
    expect(apply('multiplierPoisonsConverted', { value: '-1' })).toBe(0);
  });

  it.each([
    ['Unbound', '无缚化身'],
    ['multiplierPoisonsConverted', '酸蚀药剂'],
    ['multiplierPoisonsConverted', '酸性調合'],
  ] as const)('still finds %s with the former label %s', (id, searchQuery) => {
    const result = analyzeConfigRelevance(createEmptyBuild('poe2'), null, { searchQuery, relevantOnly: false });
    expect(result.byId[id]?.visible).toBe(true);
  });

  it('matches both Chinese 0.9.78 notes and Config controls to the shipped PoE 2 names', () => {
    const read = (path: string) => JSON.parse(readFileSync(new URL('../../' + path, import.meta.url), 'utf8'));
    const data = (name: string) => read('public/data/poe2-' + name + '.json');
    const { notes } = read('changelog.json').find((entry: { version: string }) => entry.version === '0.9.78');
    const tw = data('i18n-zh-TW');
    const cnText = notes['zh-CN'].join('\n');
    const twText = notes['zh-TW'].join('\n');
    const checkTerm = (cn: string, traditional: string) => {
      expect(cnText).toContain('「' + cn + '」');
      expect(twText).toContain('「' + traditional + '」');
    };
    const tree = data('tree-1_0').nodes;
    const node = (id: number) => tree.find((n: { id: number }) => n.id === id);
    for (const id of [16433, 42959, 56349, 16498]) checkTerm(node(id).zh, tw.treeOverlays['1_0'].nodes[id]);
    for (const id of [12795, 57253]) {
      const child = node(16433).ve.find((n: { id: number }) => n.id === id);
      checkTerm(child.zh, child.tw);
    }
    const classes = data('classes').classes;
    const cnClass = (id: string) => classes.find((c: { id: string }) => c.id === id).name.zh;
    expect(cnText).toContain(cnClass('Warrior') + '或' + cnClass('Sorceress') + '起点');
    expect(twText).toContain(tw.classes.Warrior + '或' + tw.classes.Sorceress + '起點');
    expect(cnText + twText).not.toContain('女巫');

    const { byId } = analyzeConfigRelevance(createEmptyBuild('poe2'));
    const gems = data('gems').gems;
    for (const name of ['Unbound Avatar', 'Acidic Concoction', 'Explosive Concoction', 'Bleeding Concoction',
      'Archmage', 'Living Lightning I', 'Living Lightning II', 'Swift Affliction I', 'Swift Affliction II',
      'Eviscerate', 'Worldcutter', 'Batwing Brume', 'Voltaic Barrier', 'Despair', 'Radiance',
      'Shadow Illusion', "Queen's Procession", 'Molten Crash', 'Volcanic Fissure', 'Starborn Onslaught', 'Streamlined Rounds']) {
      const gem = gems.find((g: { en: string }) => g.en === name);
      checkTerm(gem.zh, tw.gems[gem.id]);
      if (name === 'Unbound Avatar' || name === 'Acidic Concoction') {
        const control = byId[name === 'Unbound Avatar' ? 'Unbound' : 'multiplierPoisonsConverted']!;
        expect(control.labelZhCn).toContain(gem.zh);
        expect(control.labelZhTw).toContain(tw.gems[gem.id]);
      }
      if (name === 'Living Lightning I') {
        // Living Bolt is a secondary effect named in the support description.
        expect(gem.descZh).toContain('活体电光');
        expect(gem.descZhTw).toContain('活體電光');
        checkTerm('活体电光', '活體電光');
      }
    }
    const uniques = data('uniques').uniques;
    for (const name of ['Darkness Enthroned', 'Radiant Grief', 'Blackflame', "Ngamahu's Chosen",
      "Coward's Legacy", "Winter's Bite", 'Cradle of Blood']) {
      const unique = uniques.find((u: { en: string }) => u.en === name);
      checkTerm(unique.zh, tw.uniques[name]);
    }
  });
});

describe('Moving and stationary player conditions', () => {
  const version = '999_2';
  beforeAll(() => {
    const url = new URL('../../public/data/poe2-tree-1_0.json', import.meta.url);
    const tree = hydrateCompactTree(JSON.parse(readFileSync(url, 'utf8')));
    registerTreeData({ ...tree, version, isOfficialFull: false });
  });

  function withPassive(id: number) {
    const build = createEmptyBuild('poe2');
    build.tree.treeVersion = version;
    build.tree.allocatedNodeIds = [id];
    return build;
  }

  it.each([
    [23736, 'Spray and Pray', true, false],
    [16256, 'Ether Flow', true, true],
    [6304, 'Stand Ground', false, true],
    [1448, 'Bond of the Cat', false, false],
    [61991, 'Running Assault', false, false],
  ] as const)('detects player conditions for #%i %s', (id, name, moving, stationary) => {
    expect(getTreeForGame('poe2', version).nodes[id]?.name.en).toBe(name);
    const { byId } = analyzeConfigRelevance(withPassive(id), null, { relevantOnly: true });
    expect(byId.conditionMoving).toMatchObject({
      section: 'buffsAndAilments', relevant: moving, visible: moving, isCustomized: false,
    });
    expect(byId.conditionStationary).toMatchObject({
      section: 'buffsAndAilments', relevant: stationary, visible: stationary, isCustomized: false,
    });
  });

  it('ignores skill movement penalties and stationary grenades, but retains separate player mods', () => {
    const build = createEmptyBuild('poe2');
    build.config.adhesiveGrenadesStationary = 2;
    build.config.customMods = [
      '5% reduced Movement Speed Penalty from using Fire Skills while moving',
      '移動時使用冰霜技能的移動速度懲罰降低 5%',
    ].join('\n');
    const { byId } = analyzeConfigRelevance(build, null);
    expect(byId.adhesiveGrenadesStationary?.visible).toBe(true);
    expect(byId.conditionMoving?.relevant).toBe(false);
    expect(byId.conditionStationary?.relevant).toBe(false);
    build.config.customMods += '\n移動時攻擊傷害提高 15%\n靜止時每秒回復 1% 生命';
    const updated = analyzeConfigRelevance(build, null);
    expect(updated.byId.conditionMoving?.relevant).toBe(true);
    expect(updated.byId.conditionStationary?.relevant).toBe(true);
  });

  it('surfaces PoE 1 movement modifiers and Tukohama independently', () => {
    const build = createEmptyBuild('poe1');
    build.config.customMods = '20% increased Evasion Rating while you are moving';
    const { byId } = analyzeConfigRelevance(build, null);
    expect(byId.conditionMoving).toMatchObject({ relevant: true, visible: true });
    expect(byId.conditionStationary?.visible).toBe(false);
    build.config.customMods = '';
    build.config.pantheonMinor = 'Tukohama';
    const pantheon = analyzeConfigRelevance(build, null);
    expect(pantheon.byId.conditionMoving?.visible).toBe(false);
    expect(pantheon.byId.conditionStationary).toMatchObject({ relevant: true, visible: true });
  });

  it('surfaces conditionStationary for PoE 1 Armour Mastery (59936) and standalone zh-TW stationary text', () => {
    const masteryBuild = createEmptyBuild('poe1');
    masteryBuild.tree.treeVersion = '3_30';
    masteryBuild.tree.allocatedNodeIds = [45358];
    masteryBuild.tree.masteryEffects = {
      45358: "20% increased Armour per second you've been stationary, up to a maximum of 100%",
    };
    const masteryRel = analyzeConfigRelevance(masteryBuild, null, { relevantOnly: true }).byId;
    expect(masteryRel.conditionStationary).toMatchObject({
      relevant: true,
      visible: true,
      isCustomized: false,
    });
    expect(masteryRel.conditionMoving).toMatchObject({
      relevant: false,
      visible: false,
    });

    for (const line of [
      '站立時減少25%魔力回復率',
      '站立時，每秒回復1%生命',
      '靜止不動時增加15%的生命回復率',
      '每静止一秒获得 20% 护甲提高',
      '根據你站立的時間每秒提高 20% 護甲',
      '10% increased Area of Effect per second you have been stationary',
    ]) {
      const textBuild = createEmptyBuild('poe2');
      textBuild.config.customMods = line;
      const rel = analyzeConfigRelevance(textBuild, null, { relevantOnly: true }).byId;
      expect(rel.conditionStationary, line).toMatchObject({
        relevant: true,
        visible: true,
        isCustomized: false,
      });
      expect(rel.conditionMoving, line).toMatchObject({
        relevant: false,
        visible: false,
      });
    }
  });

  it('only surfaces the imported condition when the build has no related modifiers', () => {
    const build = createEmptyBuild('poe2');
    build.config.rawInputs = { conditionMoving: true, multiplierStationarySeconds: 0 };
    const moving = analyzeConfigRelevance(build, null).byId;
    expect(moving.conditionMoving).toMatchObject({ visible: true, isCustomized: true });
    expect(moving.conditionStationary).toMatchObject({ visible: false, isCustomized: false });
    build.config.rawInputs = { conditionMoving: false, multiplierStationarySeconds: 0.5 };
    const stationary = analyzeConfigRelevance(build, null).byId;
    expect(stationary.conditionMoving).toMatchObject({ visible: false, isCustomized: false });
    expect(stationary.conditionStationary).toMatchObject({ visible: true, isCustomized: true });
  });

  it('finds both controls through Show All or trilingual search without making penalties relevant', () => {
    const build = withPassive(1448);
    const all = analyzeConfigRelevance(build, null, { relevantOnly: false });
    for (const [key, queries] of [
      ['conditionMoving', ['moving', 'while moving', 'conditionMoving', '处于移动状态', '移动', '處於移動狀態', '保持移動']],
      ['conditionStationary', ['time spent stationary', 'while stationary', 'conditionStationary', '静止时间', '站立', '處於靜止狀態']],
    ] as const) {
      expect(all.byId[key]).toMatchObject({ relevant: false, visible: true });
      for (const searchQuery of queries) {
        const result = analyzeConfigRelevance(build, null, { relevantOnly: true, searchQuery });
        expect(result.byId[key], searchQuery).toMatchObject({ relevant: false, visible: true, matchesSearch: true });
        expect(result.visibleCount, searchQuery).toBe(1);
      }
    }
  });

  it.each([
    ['en', 'Are you always moving?', 'Time spent stationary (s)'],
    ['zh-CN', '处于移动状态', '处于静止状态时间（秒）'],
    ['zh-TW', '處於移動狀態', '處於靜止狀態時間（秒）'],
  ] as const)('renders customized controls and legacy stationary seconds in %s', (locale, moving, stationary) => {
    const build = createEmptyBuild('poe2');
    build.config.rawInputs = { conditionMoving: true, conditionStationary: true };
    const { byId } = analyzeConfigRelevance(build, null);
    expect(byId.conditionMoving).toMatchObject({ visible: true, isCustomized: true });
    expect(byId.conditionStationary).toMatchObject({ visible: true, isCustomized: true });
    mockStore.build = build;
    mockStore.locale = locale;
    mockStore.calc = calculateBuild(build);
    const html = renderToStaticMarkup(createElement(ConfigTab));
    expect(html).toContain(moving);
    expect(html).toContain(stationary);
    expect(html).toMatch(/data-testid="config-conditionMoving"[^>]*checked=""/);
    expect(html).toMatch(/min="0" step="any" data-testid="config-conditionStationary"[^>]*value="1"/);
  });

  it.each(['poe1', 'poe2'] as const)('updates both stationary inputs and preserves independent settings in %s', game => {
    const build = createEmptyBuild(game);
    const raw = Object.freeze({ conditionMoving: true, multiplierStationarySeconds: 3, enemyDistance: 20 });
    build.config.rawInputs = raw;
    expect(analyzeConfigRelevance(build, null).byId.conditionStationary).toMatchObject({ visible: true, isCustomized: true });
    mockStore.build = build;
    mockStore.locale = 'en';
    mockStore.calc = calculateBuild(build);
    mockStore.updateConfig.mockClear();
    mockStore.transformBuild.mockClear();
    let rendered: ReactNode;
    function Probe() { rendered = ConfigTab(); return rendered; }
    renderToStaticMarkup(createElement(Probe));
    const moving = findInputByTestId(rendered, 'config-conditionMoving')!;
    const stationary = findInputByTestId(rendered, 'config-conditionStationary')!;
    expect(stationary.value).toBe(3);
    (moving.onChange as (e: { target: { checked: boolean } }) => void)({ target: { checked: false } });
    const transform = mockStore.transformBuild.mock.lastCall![0] as (cur: Build) => Build;
    expect(transform(build).config.rawInputs).toEqual({ ...raw, conditionMoving: false });
    for (const [value, seconds] of [['0.5', 0.5], ['0', 0], ['-2', 0], ['', 0], ['Infinity', 0]] as const) {
      (stationary.onChange as (e: { target: { value: string } }) => void)({ target: { value } });
      expect(mockStore.updateConfig.mock.lastCall?.[0]).toEqual({
        rawInputs: { ...raw, multiplierStationarySeconds: seconds, conditionStationary: seconds > 0 },
      });
    }
  });
});

describe('PoE 2 Pain Attunement triggered buff control', () => {
  const key = 'conditionHitByEnemyOnLowLifeInPast8Seconds';
  const labels = [
    ['en', 'Were you hit by an enemy while you were on Low Life in the past 8 seconds?'],
    ['zh-CN', '过去 8 秒内，你是否在低血状态下被敌人击中？'],
    ['zh-TW', '過去 8 秒內，你是否在低血狀態下被敵人擊中？'],
  ] as const;

  it('is relevant when Pain Attunement is allocated and hidden for unrelated builds', () => {
    const build = createEmptyBuild('poe2');
    expect(analyzeConfigRelevance(build, null).byId[key]).toMatchObject({ visible: false, isCustomized: false });
    const tree = getTreeForGame('poe2');
    const node = { ...Object.values(tree.nodes)[0]!, id: 55048,
      name: { en: 'Pain Attunement', zh: '苦痛灵曲' },
      stats: ['Deal 20% more Damage for 8 seconds when you are Hit by an Enemy when on Low Life'],
    };
    registerTreeData({ ...tree, version: '999_0', isOfficialFull: false, nodes: { [node.id]: node } });
    build.tree.treeVersion = '999_0';
    build.tree.allocatedNodeIds = [node.id];
    expect(analyzeConfigRelevance(build, null).byId[key]).toMatchObject({
      game: 'poe2', section: 'buffsAndAilments', visible: true, relevant: true, isCustomized: false,
    });
  });

  it('recognizes custom Pain Attunement text and keeps an imported true checkbox visible', () => {
    const build = createEmptyBuild('poe2');
    build.config.customMods = 'Deal 20% more Damage for 8 seconds when you are Hit by an Enemy when on Low Life';
    expect(analyzeConfigRelevance(build, null).byId[key]?.visible).toBe(true);
    build.config.customMods = '';
    build.config.rawInputs = { [key]: true };
    expect(analyzeConfigRelevance(build, null).byId[key]).toMatchObject({ visible: true, isCustomized: true });
    build.config.rawInputs[key] = false;
    expect(analyzeConfigRelevance(build, null).byId[key]).toMatchObject({ visible: false, isCustomized: false });
  });

  it('never exposes the PoE 2 trigger for PoE 1 even with imported inputs', () => {
    const build = createEmptyBuild('poe1');
    build.config.rawInputs = { [key]: true };
    expect(analyzeConfigRelevance(build, null, { relevantOnly: false }).byId[key]).toBeUndefined();
    mockStore.build = build;
    mockStore.locale = 'en';
    mockStore.calc = calculateBuild(build);
    expect(renderToStaticMarkup(createElement(ConfigTab))).not.toContain(`config-${key}`);
  });

  it.each(labels)('renders and searches the %s label with immutable raw-input updates', (locale, label) => {
    const build = createEmptyBuild('poe2');
    build.config.rawInputs = Object.freeze({ [key]: true, conditionBeenHitRecently: false, enemyDistance: 20 });
    const originalRaw = build.config.rawInputs;
    mockStore.build = build;
    mockStore.locale = locale;
    mockStore.calc = calculateBuild(build);
    mockStore.updateConfig.mockClear();
    let rendered: ReactNode;
    function Probe() {
      rendered = ConfigTab();
      return rendered;
    }
    const html = renderToStaticMarkup(createElement(Probe));
    expect(html).toContain(label);
    expect(html).toMatch(new RegExp(`data-testid="config-${key}"[^>]*checked=""`));
    const result = analyzeConfigRelevance(build, null, { searchQuery: label });
    expect(result.byId[key]).toMatchObject({ visible: true, matchesSearch: true });
    expect(result.visibleCount).toBe(1);
    function findInput(node: ReactNode): Record<string, unknown> | undefined {
      if (Array.isArray(node)) return node.map(findInput).find(Boolean);
      if (!isValidElement<Record<string, unknown>>(node)) return undefined;
      return node.props['data-testid'] === `config-${key}` ? node.props : findInput(node.props.children as ReactNode);
    }
    const input = findInput(rendered);
    expect(input).toBeDefined();
    (input!.onChange as (event: { target: { checked: boolean } }) => void)({ target: { checked: false } });
    const update = mockStore.updateConfig.mock.calls[0]![0] as Partial<Build['config']>;
    expect(update).toEqual({ rawInputs: { [key]: false, conditionBeenHitRecently: false, enemyDistance: 20 } });
    expect(update.rawInputs).not.toBe(originalRaw);
    expect(originalRaw[key]).toBe(true);
  });
});

describe('PoE 2 Fully Broken Armour relevance', () => {
  function elementalBuild(): Build {
    const build = createEmptyBuild('poe2');
    build.mainSkillGroupId = 'spark';
    build.skills = [{
      id: 'spark', label: 'Spark', enabled: true,
      gems: [{ instanceId: 'spark', gemId: 'poe2_spark', enabled: true, level: 20, quality: 0 }],
    }];
    return build;
  }

  it('belongs to PoE 2 enemy debuffs and never appears for PoE 1', () => {
    const result = analyzeConfigRelevance(elementalBuild(), null, { relevantOnly: false });
    expect(result.byId.enemyArmourBroken).toMatchObject({ section: 'buffsAndAilments', game: 'poe2', visible: true });
    const poe1 = createEmptyBuild('poe1');
    poe1.config.rawInputs = { conditionEnemyArmourBroken: true, multiplierArmourBreak: 200 };
    expect(analyzeConfigRelevance(poe1, null, { relevantOnly: false }).byId.enemyArmourBroken).toBeUndefined();
  });

  it('is relevant for Physical damage without an armour-break text mention', () => {
    const build = createEmptyBuild('poe2');
    const calc = calculateBuild(build);
    calc.offence.damageByType.Physical.average = 100;
    expect(analyzeConfigRelevance(build, calc).byId.enemyArmourBroken).toMatchObject({ relevant: true, visible: true, isCustomized: false });
  });

  it.each(['Break 20% increased Armour', 'Fully Broken Armour', 'Armour Break', 'Broken Armour', '破甲', '护甲完全破损', '護甲完全破損'])(
    'detects Material Solidification passive text %s even with an elemental main skill', stats => {
      const build = elementalBuild();
      expect(analyzeConfigRelevance(build, null).byId.enemyArmourBroken?.relevant).toBe(false);
      const node = Object.values(getTreeForGame('poe2').nodes)[0]!;
      build.tree.allocatedNodeIds = [node.id];
      build.tree.nodeOverrides = { [node.id]: { name: 'Material Solidification', stats: [stats] } };
      expect(analyzeConfigRelevance(build, null).byId.enemyArmourBroken).toMatchObject({ relevant: true, visible: true, isCustomized: false });
    },
  );

  it('hides an unrelated elemental control but retains a customized checkbox', () => {
    const build = elementalBuild();
    expect(analyzeConfigRelevance(build, null).byId.enemyArmourBroken).toMatchObject({ relevant: false, visible: false, isCustomized: false });
    build.config.rawInputs = { conditionEnemyArmourBroken: true };
    expect(analyzeConfigRelevance(build, null).byId.enemyArmourBroken).toMatchObject({ relevant: true, visible: true, isCustomized: true });
  });

  it.each([
    [{ enemyIsArmourBroken: true }, true],
    [{ conditionEnemyArmourFullyBroken: true }, true],
    [{ enemyIsArmourBroken: false, conditionEnemyArmourFullyBroken: true }, false],
    [{ enemyIsArmourBroken: true, conditionEnemyArmourBroken: false }, false],
    [{ conditionEnemyArmourFullyBroken: true, conditionEnemyArmourBroken: false }, false],
    [{ multiplierArmourBreak: 250 }, true],
    [{ multiplierArmourBreak: 0 }, false],
  ])('honors legacy checkbox precedence and partial amounts: %j', (rawInputs, customized) => {
    const build = elementalBuild();
    build.config.rawInputs = rawInputs;
    expect(analyzeConfigRelevance(build, null).byId.enemyArmourBroken).toMatchObject({ isCustomized: customized, visible: customized });
  });

  it.each(['护甲完全破损', '破甲', '護甲完全破損', 'fully broken armour', 'broken armour'])(
    'matches trilingual search %s with one visible debuff', searchQuery => {
      const result = analyzeConfigRelevance(elementalBuild(), null, { relevantOnly: false, searchQuery });
      expect(result.byId.enemyArmourBroken).toMatchObject({ matchesSearch: true, visible: true });
      expect(result.visibleCount).toBe(1);
      expect(result.sections.buffsAndAilments.visibleCount).toBe(1);
    },
  );
});

describe('PoE 2 1.0 debuff controls', () => {
  it.each([
    [undefined, 10], [20, 10], [100, 10], [-2, 0], [0, 0], [6, 6], [6.9, 6],
    ['25', 10], ['-1', 0], ['4', 4], ['', 0], ['invalid', 0], [NaN, 0],
  ])('clamps Critical Weakness input %s to %s whole stacks', (input, expected) => {
    expect(clampPoe2CriticalWeaknessStacks(input)).toBe(expected);
  });

  it.each([
    ['en', 'Withered Stacks (0–10, +5% DoT Taken per stack)', 'Critical Weakness Stacks', '+1% Total Crit Chance per stack, max 10 stacks: +10%'],
    ['zh-CN', '凋零层数（0–10，每层承受持续伤害 +5%）', '暴击弱点层数', '每层总暴击率 +1%，最多 10 层：+10%'],
    ['zh-TW', '凋零層數（0–10，每層承受持續傷害 +5%）', '暴擊弱點層數', '每層總暴擊率 +1%，最多 10 層：+10%'],
  ] as const)('renders localized labels, tooltips and 10-stack defaults in %s', (locale, withered, stacks, critEffect) => {
    const build = createEmptyBuild('poe2');
    build.config.witheredStacks = 1;
    build.config.rawInputs = { conditionEnemyCriticalWeakness: true };
    mockStore.locale = locale;
    mockStore.build = build;
    mockStore.calc = calculateBuild(build);
    const html = renderToStaticMarkup(createElement(ConfigTab));
    expect(html).toContain(withered);
    expect(html).toContain(critEffect);
    expect(html).toContain(`aria-label="${stacks}" min="0" max="10" step="1" placeholder="10"`);
    expect(html).toMatch(new RegExp(`aria-label="${stacks}"[^>]*value="10"`));
    expect(html).toContain(`title="${locale === 'en' ? 'Enemy Critical Weakness' : locale === 'zh-CN' ? '敌人处于暴击弱点状态' : '敵人處於暴擊弱點狀態'}`);
    const controls = analyzeConfigRelevance(build, null).byId;
    const field = locale === 'en' ? 'labelEn' : locale === 'zh-CN' ? 'labelZhCn' : 'labelZhTw';
    expect(controls.witheredStacks?.[field]).toBe(withered);
    expect(controls.enemyCriticalWeakness?.[field]).toContain(critEffect);
    if (locale !== 'en') {
      expect(controls.witheredStacks?.[field]).not.toMatch(/[A-Za-z]|\[[^\]]+\|/);
      expect(controls.enemyCriticalWeakness?.[field]).not.toMatch(/[A-Za-z]|\[[^\]]+\|/);
    }
  });

  it('keeps imported Critical Weakness overrides visible and bounds the rendered value', () => {
    const build = createEmptyBuild('poe2');
    build.config.rawInputs = { enemyCriticalWeaknessStacks: 20 };
    expect(analyzeConfigRelevance(build, null).byId.enemyCriticalWeakness).toMatchObject({
      isCustomized: true, visible: true,
    });
    mockStore.locale = 'en';
    mockStore.build = build;
    mockStore.calc = calculateBuild(build);
    expect(renderToStaticMarkup(createElement(ConfigTab))).toMatch(/aria-label="Critical Weakness Stacks"[^>]*value="10"/);
  });

  it.each(['Ignite', 'Bleeding'])('shows PoE 2 Withered for non-chaos %s damage without changing PoE 1 relevance', (ailment) => {
    for (const game of ['poe1', 'poe2'] as const) {
      const build = createEmptyBuild(game);
      build.config.witheredStacks = 0;
      build.config.customMods = `20% increased Damage with ${ailment}`;
      expect(analyzeConfigRelevance(build, null).byId.witheredStacks?.visible).toBe(game === 'poe2');
    }
  });

  it.each([
    ['en', 'Withered Stacks (0–15, +6% Chaos Dmg Taken per stack)'],
    ['zh-CN', '凋零层数 (0–15, 每层+6%混沌承伤)'],
    ['zh-TW', '凋零層數 (0–15, 每層+6%混沌承傷)'],
  ] as const)('preserves PoE 1 Withered labels and ranges in %s', (locale, label) => {
    const build = createEmptyBuild('poe1');
    build.config.witheredStacks = 15;
    mockStore.locale = locale;
    mockStore.build = build;
    mockStore.calc = calculateBuild(build);
    const html = renderToStaticMarkup(createElement(ConfigTab));
    expect(html).toContain(label);
    expect(html).toMatch(/min="0" max="15"[^>]*value="15"/);
    expect(html).not.toContain('Critical Weakness');
    expect(analyzeConfigRelevance(build, null).byId.witheredStacks?.labelEn).toBe('Withered Stacks (0–15, +6% Chaos Dmg Taken per stack)');
    expect(analyzeConfigRelevance(build, null).byId.enemyCriticalWeakness).toBeUndefined();
  });
});

describe('PoE 2 Withering Disintegration and Hazard inputs', () => {
  const keys = ['witheredStacksFromYou', 'multiplierHazardsTriggeredPast8s'] as const;

  it.each([
    ['witheredStacksFromYou', 'WitheredAppliesToChaosHits'],
    ['witheredStacksFromYou', 'Withering Disintegration'],
    ['witheredStacksFromYou', 'Withered you inflict also increases Chaos Hit Damage Taken'],
    ['multiplierHazardsTriggeredPast8s', 'HazardsTriggeredPast8s'],
    ['multiplierHazardsTriggeredPast8s', 'Escalating Mayhem'],
    ['multiplierHazardsTriggeredPast8s', 'Mechanical Genius'],
  ] as const)('surfaces %s for active mechanic %s', (key, mechanic) => {
    const build = createEmptyBuild('poe2');
    expect(analyzeConfigRelevance(build, null).byId[key]).toMatchObject({ visible: false, isCustomized: false });
    build.config.customMods = mechanic;
    expect(analyzeConfigRelevance(build, null).byId[key]).toMatchObject({ visible: true, game: 'poe2', isCustomized: false });
  });

  it('detects allocated passive names and hides both controls when the passive is removed', () => {
    const build = createEmptyBuild('poe2');
    const node = Object.values(getTreeForGame('poe2').nodes)[0]!;
    build.tree.allocatedNodeIds = [node.id];
    build.tree.nodeOverrides = { [node.id]: { name: 'Withering Disintegration / Mechanical Genius', stats: [] } };
    for (const key of keys) expect(analyzeConfigRelevance(build, null).byId[key]?.visible).toBe(true);
    build.tree.allocatedNodeIds = [];
    for (const key of keys) expect(analyzeConfigRelevance(build, null).byId[key]?.visible).toBe(false);
  });

  it('skips flags and condition tags with empty runtime sources and continues to valid rows (#3037)', () => {
    const build = createEmptyBuild('poe2');
    build.skills = [{ id: 'main', label: 'Main', enabled: true,
      gems: [{ instanceId: 'spark', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }] }];
    const def = getGemById('poe2', 'poe2_spark')!;
    const previous = def.compiledMods;
    const row = (source?: string) => ({
      source, name: 'WitheredAppliesToChaosHits', type: 'FLAG' as const, value: true, flags: 0, keywordFlags: 0,
      tags: [{ type: 'Multiplier' as const, var: 'HazardsTriggeredPast8s' }, { type: 'Condition' as const, var: 'FullMana' }],
    });
    try {
      def.compiledMods = [row(), row(''), row('  ')];
      const empty = analyzeConfigRelevance(build, null);
      def.compiledMods.push(row('Item:1'));
      const valid = analyzeConfigRelevance(build, null);
      for (const key of [...keys, 'conditionFullMana']) {
        expect(empty.byId[key]?.visible).toBe(false);
        expect(valid.byId[key]?.visible).toBe(true);
      }
    } finally {
      def.compiledMods = previous;
    }
  });

  it('recognizes compiled semantic flags and multiplier tags without display text', () => {
    const build = createEmptyBuild('poe2');
    build.skills = [{ id: 'main', label: 'Main', enabled: true,
      gems: [{ instanceId: 'spark', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }] }];
    const def = getGemById('poe2', 'poe2_spark')!;
    const previous = def.compiledMods;
    try {
      def.compiledMods = [
        { name: 'WitheredAppliesToChaosHits', type: 'FLAG', value: true, flags: 0, keywordFlags: 0 },
        { name: 'Damage', type: 'INC', value: 8, flags: 0, keywordFlags: 0,
          tags: [{ type: 'Multiplier', var: 'HazardsTriggeredPast8s' }] },
      ];
      for (const key of keys) expect(analyzeConfigRelevance(build, null).byId[key]?.visible).toBe(true);
      build.skills[0]!.gems[0]!.enabled = false;
      for (const key of keys) expect(analyzeConfigRelevance(build, null).byId[key]?.visible).toBe(false);
    } finally {
      def.compiledMods = previous;
    }
  });

  it('retains explicit zero overrides and never exposes the inputs for PoE 1', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const build = createEmptyBuild(game);
      build.config.witheredStacksFromYou = 0;
      build.config.rawInputs = { multiplierHazardsTriggeredPast8s: 0 };
      const controls = analyzeConfigRelevance(build, null, { relevantOnly: false }).byId;
      for (const key of keys) {
        if (game === 'poe2') expect(controls[key]).toMatchObject({ visible: true, isCustomized: true });
        else expect(controls[key]).toBeUndefined();
      }
      mockStore.build = build;
      mockStore.calc = calculateBuild(build);
      const html = renderToStaticMarkup(createElement(ConfigTab));
      for (const key of keys) expect(html.includes(`config-${key}`)).toBe(game === 'poe2');
    }
  });

  it.each([
    ['en', 'Withered stacks from you', '# of Hazards triggered in past 8s', 'All'],
    ['zh-CN', '由你施加的凋零层数', '过去 8 秒内触发的危害数', '全部'],
    ['zh-TW', '由你施加的凋零層數', '過去 8 秒內觸發的危害數', '全部'],
  ] as const)('renders localized labels, ranges and an unset all-stacks default in %s', (locale, withered, hazards, placeholder) => {
    const build = createEmptyBuild('poe2');
    build.config.customMods = 'Withering Disintegration\nEscalating Mayhem';
    mockStore.build = build;
    mockStore.locale = locale;
    mockStore.calc = calculateBuild(build);
    const html = renderToStaticMarkup(createElement(ConfigTab));
    expect(html).toContain(withered);
    expect(html).toContain(hazards);
    expect(html).toContain(`min="0" max="10" step="1" data-testid="config-witheredStacksFromYou" placeholder="${placeholder}"`);
    expect(html).toMatch(/data-testid="config-witheredStacksFromYou"[^>]*value=""/);
    expect(html).toContain('min="0" max="100" step="1" data-testid="config-multiplierHazardsTriggeredPast8s"');
    for (const [key, searchQuery] of [[keys[0], withered], [keys[1], hazards]]) {
      const result = analyzeConfigRelevance(build, null, { searchQuery });
      expect(result.byId[key!]).toMatchObject({ visible: true, matchesSearch: true });
      expect(result.visibleCount).toBe(1);
    }
  });

  it('clamps whole numbers, clears the optional stack override and preserves other raw inputs', () => {
    const build = createEmptyBuild('poe2');
    build.config.witheredStacksFromYou = 25;
    build.config.rawInputs = Object.freeze({ multiplierHazardsTriggeredPast8s: 200, enemyDistance: 20 });
    mockStore.build = build;
    mockStore.locale = 'en';
    mockStore.calc = calculateBuild(build);
    mockStore.updateConfig.mockClear();
    mockStore.transformBuild.mockClear();
    let rendered: ReactNode;
    function Probe() { rendered = ConfigTab(); return rendered; }
    renderToStaticMarkup(createElement(Probe));
    function findInput(node: ReactNode, key: string): Record<string, unknown> | undefined {
      if (Array.isArray(node)) return node.map(child => findInput(child, key)).find(Boolean);
      if (!isValidElement<Record<string, unknown>>(node)) return undefined;
      return node.props['data-testid'] === `config-${key}` ? node.props : findInput(node.props.children as ReactNode, key);
    }
    const withered = findInput(rendered, keys[0])!;
    const hazards = findInput(rendered, keys[1])!;
    expect(withered.value).toBe(10);
    expect(hazards.value).toBe(100);
    for (const [value, expected] of [['11', 10], ['-2', 0], ['4.9', 4], ['', undefined]]) {
      (withered.onChange as (e: { target: { value: string } }) => void)({ target: { value: value as string } });
      expect(mockStore.updateConfig.mock.lastCall?.[0]).toEqual({ witheredStacksFromYou: expected });
    }
    for (const [value, expected] of [['101', 100], ['-2', 0], ['4.9', 4]]) {
      (hazards.onChange as (e: { target: { value: string } }) => void)({ target: { value: value as string } });
      const transform = mockStore.transformBuild.mock.lastCall![0] as (cur: Build) => Build;
      expect(transform(build).config.rawInputs).toEqual({ multiplierHazardsTriggeredPast8s: expected, enemyDistance: 20 });
      expect(build.config.rawInputs!.multiplierHazardsTriggeredPast8s).toBe(200);
    }
  });
});

describe('PoE 2 Festering Wounds control', () => {
  const key = 'festeringWoundsStacks';
  const testId = `config-${key}`;

  it('shows the control for Poison DPS without an Impale source, including Gas Grenade', () => {
    const build = createEmptyBuild('poe2');
    expect(analyzeConfigRelevance(build).byId[key]).toMatchObject({ visible: false, isCustomized: false });
    expect(analyzeConfigRelevance(build, null, { relevantOnly: false }).byId[key]?.visible).toBe(true);

    const calc = calculateBuild(build);
    build.skills[0]!.gems[0] = { ...build.skills[0]!.gems[0]!, gemId: 'poe2_toxicgrenade', statSetIndex: 2 };
    const poisonCalc = { ...calc, offence: { ...calc.offence, poisonDps: 100, impaleDps: 0 } };
    expect(analyzeConfigRelevance(build, poisonCalc).byId[key]).toMatchObject({ relevant: true, visible: true });
  });

  it.each(['Festering Wounds', '溃烂伤口', '潰爛傷口', 'Extract Impale', '提取穿刺'])('recognizes the mechanic text %s', text => {
    const build = createEmptyBuild('poe2');
    build.config.customMods = text;
    expect(analyzeConfigRelevance(build).byId[key]).toMatchObject({ relevant: true, visible: true });
  });

  it.each(['溃烂伤口', '潰爛傷口', '穿刺', 'Festering'])('finds the control via %s on a non-Poison build', searchQuery => {
    const build = createEmptyBuild('poe2');
    expect(analyzeConfigRelevance(build, null, { searchQuery }).byId[key])
      .toMatchObject({ matchesSearch: true, visible: true });
    expect(analyzeConfigRelevance(createEmptyBuild('poe1'), null, { relevantOnly: false, searchQuery }).byId[key])
      .toBeUndefined();
  });

  it('treats positive stacks as customized and hides the control entirely in PoE 1', () => {
    const build = createEmptyBuild('poe2');
    build.config.festeringWoundsStacks = 12;
    expect(analyzeConfigRelevance(build).byId[key]).toMatchObject({ visible: true, isCustomized: true });
    build.config.festeringWoundsStacks = 0;
    expect(analyzeConfigRelevance(build).byId[key]).toMatchObject({ visible: false, isCustomized: false });

    mockStore.build = createEmptyBuild('poe1');
    mockStore.build.config.festeringWoundsStacks = 12;
    mockStore.calc = calculateBuild(mockStore.build);
    expect(renderToStaticMarkup(createElement(ConfigTab))).not.toContain(testId);
  });

  it.each(['0_5', '0-5', 'v0_5', 'V0.5', ' 0_5 '])('omits the control in all filter modes on historical tree %j', treeVersion => {
    const build = createEmptyBuild('poe2');
    build.tree.treeVersion = treeVersion;
    build.config.customMods = 'Festering Wounds';
    build.config.festeringWoundsStacks = 15;
    build.config.rawInputs = { multiplierFesteringWounds: 15, multiplierFesteringWoundStackCount: 15 };
    expect(supportsFesteringWounds('poe2', treeVersion)).toBe(false);
    for (const options of [{ relevantOnly: true }, { relevantOnly: false }, { searchQuery: 'Festering' }]) {
      expect(analyzeConfigRelevance(build, null, options).byId[key]).toBeUndefined();
    }
    mockStore.build = build;
    mockStore.calc = calculateBuild(build);
    expect(renderToStaticMarkup(createElement(ConfigTab))).not.toContain(testId);
  });

  it.each([
    ['en', 'Festering Wounds on enemy (0–20, 2% more Poison Effect per stack)', 'Extracting Impale from a Poisoned target'],
    ['zh-CN', '敌人溃烂伤口层数（0–20，每层中毒效果总增 2%）', '从中毒目标提取穿刺时施加溃烂伤口'],
    ['zh-TW', '敵人潰爛傷口層數（0–20，每層中毒效果更多 2%）', '從中毒目標提取穿刺時施加潰爛傷口'],
  ] as const)('renders the localized label and tooltip in %s', (locale, label, tooltip) => {
    const build = createEmptyBuild('poe2');
    build.config.customMods = 'Festering Wounds';
    mockStore.build = build;
    mockStore.locale = locale;
    mockStore.calc = calculateBuild(build);
    const html = renderToStaticMarkup(createElement(ConfigTab));
    const field = html.match(/<label[^>]*>[^<]*<span[^>]*>[^<]*<\/span><input[^>]*data-testid="config-festeringWoundsStacks"[^>]*\/><\/label>/)?.[0];
    expect(field).toContain(label);
    expect(field).toContain(`title="${tooltip}`);
    expect(field).toContain(`type="number" min="0" max="20" step="1" data-testid="${testId}"`);
    expect(field).toContain('value="0"');
    if (locale !== 'en') expect(field).not.toMatch(/Festering Wounds|\[[^\]]+\|[^\]]+\]/);
  });

  it('resolves valid raw values in alias order and gives explicit zero precedence', () => {
    const rawInputs = {
      multiplierFesteringWounds: '15', multiplierFesteringWoundStackCount: 18, multiplierFesteringWoundStack: 12,
    };
    expect(getEffectiveFesteringWoundsStacks({ rawInputs })).toBe(15);
    expect(getEffectiveFesteringWoundsStacks({ festeringWoundsStacks: 0, rawInputs })).toBe(0);
    expect(getEffectiveFesteringWoundsStacks({ rawInputs: { ...rawInputs, multiplierFesteringWounds: true } })).toBe(18);
    expect(getEffectiveFesteringWoundsStacks({
      rawInputs: { ...rawInputs, multiplierFesteringWounds: ' ', multiplierFesteringWoundStackCount: Infinity },
    })).toBe(12);
    expect(getEffectiveFesteringWoundsStacks({
      rawInputs: { multiplierFesteringWoundStack: '' },
    })).toBe(0);
  });

  it.each<NonNullable<Build['config']['rawInputs']>>([
    { multiplierFesteringWounds: '15.9', multiplierFesteringWoundStackCount: 19, multiplierFesteringWoundStack: 20 },
    { multiplierFesteringWoundStackCount: '15.9' },
    { multiplierFesteringWoundStack: '15.9' },
  ])('reads and clears Festering Wounds aliases %j on edit', rawInputs => {
    const build = createEmptyBuild('poe2');
    build.tree.treeVersion = '1_0';
    const originalRaw = Object.freeze({
      ...rawInputs,
      enemyDistance: 20,
    });
    build.config.rawInputs = originalRaw;
    expect(analyzeConfigRelevance(build).byId[key]).toMatchObject({ visible: true, isCustomized: true });
    build.config.festeringWoundsStacks = 0.9;
    expect(analyzeConfigRelevance(build).byId[key]).toMatchObject({ visible: false, isCustomized: false });
    delete build.config.festeringWoundsStacks;

    mockStore.build = build;
    mockStore.calc = calculateBuild(build);
    let rendered: ReactNode;
    function Probe() { rendered = ConfigTab(); return rendered; }
    renderToStaticMarkup(createElement(Probe));
    const input = findInputByTestId(rendered, testId)!;
    expect(input.value).toBe(15);
    const onChange = input.onChange as (event: { target: { value: string } }) => void;
    for (const [value, expected] of [['0', undefined], ['25', 20], ['-3', undefined], ['7.9', 7], ['', undefined]] as const) {
      onChange({ target: { value } });
      expect(mockStore.updateConfig).toHaveBeenLastCalledWith({
        festeringWoundsStacks: expected, rawInputs: { enemyDistance: 20 },
      });
    }
    expect(build.config.rawInputs).toBe(originalRaw);
  });
});

describe('configRelevance smart filter & trilingual search', () => {
  it('filters PoE 1 controls to relevant mechanics while hiding unrelated melee/ailment toggles', () => {
    const base = createEmptyBuild('poe1');
    const build: Build = {
      ...base,
      classId: 'Witch',
      ascendancyId: 'Elementalist',
      skills: [
        {
          id: 'main',
          label: 'Main',
          enabled: true,
          gems: [{ instanceId: 'arc1', gemId: 'poe1_arc', level: 20, quality: 0, enabled: true }],
        },
      ],
      mainSkillGroupId: 'main',
      config: {
        ...base.config,
        usePowerCharges: false,
        powerCharges: 3,
        useFrenzyCharges: false,
        useEnduranceCharges: false,
        onslaught: false,
        enemyShocked: true,
        shockValue: 20,
        enemyIsBoss: 'Pinnacle',
        enemyFireResist: 50,
        enemyColdResist: 50,
        enemyLightningResist: 50,
        enemyChaosResist: 30,
        customMods: '',
        rawInputs: {},
      },
    };
    const calc = calculateBuild(build);
    const rel = analyzeConfigRelevance(build, calc, { relevantOnly: true });

    expect(rel.totalCount).toBeGreaterThan(35);
    expect(rel.relevantCount).toBeLessThan(rel.totalCount);
    expect(rel.visibleCount).toBe(rel.relevantCount);

    // Pure Lightning spell build -> Lightning resist, Lightning exposure, Shock, Enemy boss/level are relevant
    expect(rel.byId.enemyShocked?.relevant).toBe(true);
    expect(rel.byId.enemyLightningResist?.relevant).toBe(true);
    expect(rel.byId.enemyLightningExposure?.relevant).toBe(true);
    expect(rel.byId.enemyIsBoss?.relevant).toBe(true);
    expect(rel.byId.enemyLevel?.relevant).toBe(true);

    // Unrelated mechanics (Rage, Fortify, Withered, Fire/Cold/Chaos resist, Bleeding, Banner) stay hidden
    expect(rel.byId.rage?.relevant).toBe(false);
    expect(rel.byId.rage?.visible).toBe(false);
    expect(rel.byId.witheredStacks?.relevant).toBe(false);
    expect(rel.byId.enemyFireResist?.relevant).toBe(false);
    expect(rel.byId.enemyColdResist?.relevant).toBe(false);
    expect(rel.byId.enemyChaosResist?.relevant).toBe(false);
    expect(rel.byId.enemyBleeding?.relevant).toBe(false);
    expect(rel.byId.bannerPlanted?.relevant).toBe(false);

    // Show All reveals every PoE 1 control
    const all = analyzeConfigRelevance(build, calc, { relevantOnly: false });
    expect(all.visibleCount).toBe(all.totalCount);
    expect(all.byId.rage?.visible).toBe(true);
    expect(all.byId.witheredStacks?.visible).toBe(true);
  });

  it('always keeps non-default customized controls visible even on builds without that mechanic', () => {
    const base = createEmptyBuild('poe1');
    const build: Build = {
      ...base,
      bandit: 'Alira',
      config: {
        ...base.config,
        usePowerCharges: false,
        enemyShocked: false,
        shockValue: 0,
        enemyIsBoss: 'Guardian',
        enemyFireResist: 68, // manually customized away from 40% Guardian preset!
        enemyColdResist: 40,
        enemyLightningResist: 40,
        enemyChaosResist: 25,
        witheredStacks: 12,
        conditionLowLife: true,
        pantheonMajor: 'Solaris',
        rage: 25,
        rawInputs: {
          conditionEnemyFrozen: true,
          buffAdrenaline: true,
          enemyDistance: 45,
        },
      },
    };

    const rel = analyzeConfigRelevance(build, null, { relevantOnly: true });
    for (const id of [
      'bandit',
      'enemyFireResist',
      'witheredStacks',
      'conditionLowLife',
      'pantheonMajor',
      'rage',
      'enemyFrozen',
      'buffAdrenaline',
      'enemyDistance',
    ]) {
      expect(rel.byId[id]?.isCustomized, `${id} should be marked customized`).toBe(true);
      expect(rel.byId[id]?.relevant, `${id} should remain relevant`).toBe(true);
      expect(rel.byId[id]?.visible, `${id} should remain visible in Relevant Only`).toBe(true);
    }
    expect(rel.byId.enemyColdResist?.isCustomized).toBe(false);
  });

  it('classifies PoE 2 Spirit skill rows, Stormweaver mechanics, and Martial Artist controls cleanly', () => {
    const poe2Build = createSamplePoe2Build();
    const calc = calculateBuild(poe2Build);
    const rel = analyzeConfigRelevance(poe2Build, calc, { relevantOnly: true });

    expect(rel.sections.spirit.totalCount).toBeGreaterThan(0);
    expect(rel.sections.spirit.visible).toBe(true);
    expect(rel.byId.enemyShocked?.relevant).toBe(true);
    expect(rel.byId.enemyLightningResist?.relevant).toBe(true);
    // PoE 1-only controls must never appear on PoE 2
    expect(rel.byId.bandit).toBeUndefined();
    expect(rel.byId.pantheonMajor).toBeUndefined();
    expect(rel.byId.activeGuardSkill).toBeUndefined();
  });

  it('matches instant trilingual search queries across EN, zh-CN, and zh-TW', () => {
    const poe1Sample = getSampleBuild('poe1');
    const calc = calculateBuild(poe1Sample);

    for (const query of ['wither', '凋零', '枯萎']) {
      const res = analyzeConfigRelevance(poe1Sample, calc, {
        relevantOnly: false,
        searchQuery: query,
      });
      expect(res.byId.witheredStacks?.visible, `query "${query}" should match witheredStacks`).toBe(
        true,
      );
      expect(res.visibleCount).toBeLessThan(5);
    }

    for (const query of ['Power Charge', '暴击球', '暴擊球']) {
      const res = analyzeConfigRelevance(poe1Sample, calc, {
        relevantOnly: false,
        searchQuery: query,
      });
      expect(res.byId.powerCharges?.visible, `query "${query}" should match powerCharges`).toBe(true);
    }

    expect(matchesConfigSearchQuery(['Tailwind (+8% Action Speed)', '顺风', '順風'], '順風')).toBe(
      true,
    );
    expect(matchesConfigSearchQuery(['Tailwind (+8% Action Speed)', '顺风', '順風'], '顺风')).toBe(
      true,
    );
  });

  it.each([
    ['en', 'Relevant Only', 'Show All', 'Search config'],
    ['zh-CN', '仅显示相关', '显示全部', '搜索配置项'],
    ['zh-TW', '僅顯示相關', '顯示全部', '搜尋設定項'],
  ] as const)('renders sticky toolbar and localized badge in %s with zero Simplified leaks in zh-TW', (locale, relBtn, allBtn, placeholder) => {
    mockStore.locale = locale;
    mockStore.build = getSampleBuild('poe1');
    mockStore.calc = calculateBuild(mockStore.build);

    const html = renderToStaticMarkup(createElement(ConfigTab));
    expect(html).toContain('data-testid="config-filter-toolbar"');
    expect(html).toContain('data-testid="config-relevant-toggle"');
    expect(html).toContain('data-testid="config-relevant-count"');
    expect(html).toContain('data-testid="config-search-input"');
    expect(html).toContain(relBtn);
    expect(html).toContain(allBtn);
    expect(html).toContain(placeholder);
    if (locale === 'zh-TW') {
      expect(html).not.toContain('仅显示');
      expect(html).not.toContain('搜索配置项');
    }
  });

  it('surfaces Sigil of Power 0-4 stage control in ConfigTab when Sigil of Power is socketed and hides when absent', () => {
    const basePoe2 = getSampleBuild('poe2');
    const withoutSigil = analyzeConfigRelevance(basePoe2, calculateBuild(basePoe2), { relevantOnly: true });
    expect(withoutSigil.byId.sigilOfPowerStages?.relevant).toBe(false);
    expect(withoutSigil.byId.sigilOfPowerStages?.visible).toBe(false);

    const withSigil: Build = {
      ...basePoe2,
      skills: [
        ...basePoe2.skills,
        {
          id: 'sg_sigil',
          label: 'Sigil of Power',
          enabled: true,
          weaponSets: [2],
          gems: [{ instanceId: 'g_sigil', gemId: 'poe2_sigilofpower', level: 18, quality: 0, enabled: true }],
        },
      ],
    };
    const calcWithSigil = calculateBuild(withSigil);
    const rel = analyzeConfigRelevance(withSigil, calcWithSigil, { relevantOnly: true });
    expect(rel.byId.sigilOfPowerStages?.relevant).toBe(true);
    expect(rel.byId.sigilOfPowerStages?.visible).toBe(true);

    mockStore.locale = 'zh-CN';
    mockStore.build = withSigil;
    mockStore.calc = calcWithSigil;
    const html = renderToStaticMarkup(createElement(ConfigTab));
    expect(html).toContain('data-testid="config-sigil-of-power-stages"');
    expect(html).toContain('威能法印层数');
    expect(html).toContain('data-testid="sigil-stage-btn-0"');
    expect(html).toContain('data-testid="sigil-stage-btn-4"');
  });

  it('produces trilingual jewel transparency hints for empty Megalomaniac and PoE 2 Heroic Tragedy, plus Flameblast default max stages', () => {
    const poe2Build = getSampleBuild('poe2');
    const tree = getTreeForGame('poe2');

    const emptyMegaHint = getJewelTransparencyHint(
      {
        id: 'j_mega',
        name: 'Megalomaniac',
        nameZh: '妄想症',
        baseName: 'Diamond',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: [],
      },
      46882,
      poe2Build,
      tree,
      'zh-CN',
    );
    expect(emptyMegaHint?.tone).toBe('amber');
    expect(emptyMegaHint?.detailText).toContain('WeGame');

    const heroicHint = getJewelTransparencyHint(
      {
        id: 'j_heroic',
        name: 'Heroic Tragedy',
        nameZh: '英雄的悲歌',
        baseName: 'Timeless Jewel',
        rarity: 'UNIQUE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: ['Remembrancing 5839 songworthy deeds by the line of Vorana'],
      },
      26196,
      poe2Build,
      tree,
      'zh-CN',
    );
    expect(heroicHint?.tone).toBe('sky');
    expect(heroicHint?.detailText).toContain('黑镰的训练');
    expect(heroicHint?.detailText).toContain('服务端');
    expect(heroicHint?.detailText).not.toContain('手动覆写');

    expect(
      getGemDefaultMaxStages({
        id: 'poe2_flameblast',
        name: { en: 'Flameblast', zh: '烈焰爆破' },
        category: 'active',
        game: 'poe2',
        color: 'blue',
        tags: ['Spell', 'Fire', 'Channelling'],
        modFlags: 0,
        keywordFlags: 0,
        stats: [],
        compiledMods: [
          {
            name: 'Multiplier:FlameblastMaxStages',
            type: 'BASE',
            value: 10,
            flags: 0,
            keywordFlags: 0,
          },
        ],
      }),
    ).toBe(10);

    // Self-Chill relevance: automatically visible under Relevant Only when Winterweave is equipped
    const poe1WithWw = getSampleBuild('poe1');
    const wwId = 'ring_winterweave';
    poe1WithWw.items[wwId] = {
      id: wwId,
      name: 'Winterweave',
      baseName: 'Coral Ring',
      rarity: 'UNIQUE',
      slotType: 'Ring 1',
      quality: 0,
      implicits: [],
      explicits: ['The Effect of Chill on you is reversed'],
    };
    poe1WithWw.equipped['Ring 1'] = wwId;
    const relWw = analyzeConfigRelevance(poe1WithWw, calculateBuild(poe1WithWw), {
      relevantOnly: true,
      searchQuery: '',
      spiritRows: [],
    });
    expect(relWw.byId.playerChilled?.visible).toBe(true);
    expect(relWw.byId.playerChilled?.relevant).toBe(true);

    // Generic `increased effect of chill on you` also triggers Self-Chill relevance
    const poe1IncChill = getSampleBuild('poe1');
    poe1IncChill.config = {
      ...poe1IncChill.config,
      customMods: '25% increased effect of Chill on you',
    };
    const relIncChill = analyzeConfigRelevance(poe1IncChill, calculateBuild(poe1IncChill), {
      relevantOnly: true,
      searchQuery: '',
      spiritRows: [],
    });
    expect(relIncChill.byId.playerChilled?.visible).toBe(true);
    expect(relIncChill.byId.playerChilled?.relevant).toBe(true);
  });
});

describe('PoE 2 1.0 Martyr of the First Edict passive point toggle', () => {
  it('shows by default for PoE 2 1.0 Lv.65+ builds, hides on PoE 1 and pre-1.0 trees, and updates config cleanly', () => {
    const poe2Endgame = createSamplePoe2Build();
    poe2Endgame.level = 90;
    poe2Endgame.tree.treeVersion = '1_0';
    const relEndgame = analyzeConfigRelevance(poe2Endgame, null, { relevantOnly: true });
    expect(relEndgame.byId.poe2MartyrPassivePoint).toMatchObject({
      game: 'poe2',
      section: 'combat',
      visible: true,
      relevant: true,
      isCustomized: false,
    });

    // Campaign Lv.64 stays hidden under Relevant Only unless explicitly overridden or searched
    const poe2Campaign = { ...poe2Endgame, level: 64 };
    expect(analyzeConfigRelevance(poe2Campaign, null, { relevantOnly: true }).byId.poe2MartyrPassivePoint?.visible).toBe(false);
    expect(
      analyzeConfigRelevance(poe2Campaign, null, { relevantOnly: false, searchQuery: '殉道者' }).byId
        .poe2MartyrPassivePoint?.visible,
    ).toBe(true);

    // Explicitly toggling off on Lv.90 marks customized and remains visible
    const poe2Disabled: Build = {
      ...poe2Endgame,
      config: { ...poe2Endgame.config, poe2MartyrPassivePoint: false },
    };
    expect(analyzeConfigRelevance(poe2Disabled, null, { relevantOnly: true }).byId.poe2MartyrPassivePoint).toMatchObject({
      visible: true,
      relevant: true,
      isCustomized: true,
    });

    // Historical 0_5 and PoE 1 never expose this control
    const poe2Pre1: Build = {
      ...poe2Endgame,
      tree: { ...poe2Endgame.tree, treeVersion: '0_5' },
    };
    expect(analyzeConfigRelevance(poe2Pre1, null, { relevantOnly: false }).byId.poe2MartyrPassivePoint).toBeUndefined();
    expect(analyzeConfigRelevance(createEmptyBuild('poe1'), null, { relevantOnly: false }).byId.poe2MartyrPassivePoint).toBeUndefined();

    // Renders checked by default at Lv.90 and calls updateConfig({ poe2MartyrPassivePoint: false })
    mockStore.build = poe2Endgame;
    mockStore.locale = 'zh-CN';
    mockStore.calc = calculateBuild(poe2Endgame);
    mockStore.updateConfig.mockClear();
    let rendered: ReactNode;
    function Probe() {
      rendered = ConfigTab();
      return rendered;
    }
    const html = renderToStaticMarkup(createElement(Probe));
    expect(html).toContain('第一法令的殉道者');
    expect(html).toMatch(/data-testid="config-poe2MartyrPassivePoint"[^>]*checked=""/);

    function findInput(node: ReactNode): Record<string, unknown> | undefined {
      if (Array.isArray(node)) return node.map(findInput).find(Boolean);
      if (!isValidElement<Record<string, unknown>>(node)) return undefined;
      return node.props['data-testid'] === 'config-poe2MartyrPassivePoint'
        ? node.props
        : findInput(node.props.children as ReactNode);
    }
    const input = findInput(rendered);
    expect(input).toBeDefined();
    (input!.onChange as (event: { target: { checked: boolean } }) => void)({ target: { checked: false } });
    expect(mockStore.updateConfig).toHaveBeenCalledWith({ poe2MartyrPassivePoint: false });
  });
});

describe('PoE 2 Boosted and Empowered skill config controls', () => {
  const boostedLabels = [
    ['en', 'Skill is Boosted (counts as Empowered)', '(auto via Boosted)'],
    ['zh-CN', '技能处于加持状态（同时视为强化技能）', '(由加持自动激活)'],
    ['zh-TW', '技能處於加持狀態（同時視為強化技能）', '(由加持自動啟用)'],
  ] as const;

  const empoweredLabels = [
    ['en', 'Skill is Empowered'],
    ['zh-CN', '技能处于强化状态'],
    ['zh-TW', '技能處於強化狀態'],
  ] as const;

  function registerBoostedEmpoweredTree(): void {
    const baseTree = getTreeForGame('poe2');
    const template = Object.values(baseTree.nodes)[0]!;
    registerTreeData({
      ...baseTree,
      version: '999_1',
      isOfficialFull: false,
      nodes: {
        44424: {
          ...template,
          id: 44424,
          name: { en: 'For Battle', zh: '为了战斗', zhTw: '為了戰鬥' },
          stats: ['Gain Onslaught for 8 seconds on Killing Blow with Boosted Skills'],
          statsZh: ['增幅技能造成击杀一击时，获得猛攻，持续 8 秒'],
        },
        40321: {
          ...template,
          id: 40321,
          name: { en: 'Boosted Skill Damage', zh: '加持技能伤害', zhTw: '加持技能傷害' },
          stats: ['Boosted Skills deal 15% increased Damage'],
          statsZh: ['增幅技能伤害提高 15%'],
        },
        7668: {
          ...template,
          id: 7668,
          name: { en: 'Crushing Fear', zh: '碾碎恐惧', zhTw: '碾碎恐懼' },
          stats: ['10% increased effect of Intimidate', 'Empowered Attacks deal 35% increased Damage'],
          statsZh: ['威吓效果提高 10%', '强化攻击造成的伤害提高 35%'],
        },
        44974: {
          ...template,
          id: 44974,
          name: { en: 'Hail', zh: '冰雹骤降', zhTw: '冰雹驟降' },
          stats: ['Empowered Attacks Gain 16% of Damage as Extra Cold Damage'],
          statsZh: ['被强化攻击获得 16% 的伤害作为额外冰霜伤害'],
        },
      },
    });
  }

  it('surfaces conditionBoosted for Boosted Skills nodes in weaponSet1NodeIds regardless of active weapon set', () => {
    registerBoostedEmpoweredTree();
    const build = createEmptyBuild('poe2');
    build.tree.treeVersion = '999_1';
    expect(analyzeConfigRelevance(build, null).byId.conditionBoosted).toMatchObject({
      game: 'poe2',
      section: 'buffsAndAilments',
      relevant: false,
      visible: false,
      isCustomized: false,
    });

    build.tree.weaponSet1NodeIds = [44424, 40321];
    build.activeWeaponSet = 1;
    expect(analyzeConfigRelevance(build, null).byId.conditionBoosted).toMatchObject({
      game: 'poe2',
      section: 'buffsAndAilments',
      relevant: true,
      visible: true,
      isCustomized: false,
    });

    // Still detected when viewing Weapon Set 2 (e.g., boost/warcry setup on another weapon set)
    build.activeWeaponSet = 2;
    expect(analyzeConfigRelevance(build, null).byId.conditionBoosted).toMatchObject({
      relevant: true,
      visible: true,
    });
  });

  it('surfaces conditionEmpowered for Crushing Fear, Hail, and Intimidate warcry', () => {
    registerBoostedEmpoweredTree();

    for (const nodeId of [7668, 44974]) {
      const build = createEmptyBuild('poe2');
      build.tree.treeVersion = '999_1';
      build.tree.allocatedNodeIds = [nodeId];
      expect(analyzeConfigRelevance(build, null).byId.conditionEmpowered).toMatchObject({
        game: 'poe2',
        section: 'buffsAndAilments',
        relevant: true,
        visible: true,
        isCustomized: false,
      });
    }

    const warcryBuild = createEmptyBuild('poe2');
    warcryBuild.skills = [
      {
        id: 'warcry',
        label: 'Warcry',
        enabled: true,
        gems: [
          {
            instanceId: 'intimidate',
            gemId: 'poe2_intimidate',
            nameSpec: 'Intimidate',
            level: 20,
            quality: 0,
            enabled: true,
          },
        ],
      },
    ];
    expect(analyzeConfigRelevance(warcryBuild, null).byId.conditionEmpowered).toMatchObject({
      game: 'poe2',
      section: 'buffsAndAilments',
      relevant: true,
      visible: true,
      isCustomized: false,
    });
  });

  it('stays hidden on unrelated PoE 2 builds under relevantOnly and matches trilingual search queries', () => {
    const build = createEmptyBuild('poe2');
    const rel = analyzeConfigRelevance(build, null, { relevantOnly: true });
    expect(rel.byId.conditionBoosted).toMatchObject({ relevant: false, visible: false });
    expect(rel.byId.conditionEmpowered).toMatchObject({ relevant: false, visible: false });

    for (const query of ['Boosted', '加持', '為了戰鬥', 'for battle']) {
      const res = analyzeConfigRelevance(build, null, { relevantOnly: false, searchQuery: query });
      expect(res.byId.conditionBoosted, `query "${query}"`).toMatchObject({
        matchesSearch: true,
        visible: true,
      });
    }

    for (const query of ['Empowered', '强化', '強化', 'warcry', '战吼', '戰吼']) {
      const res = analyzeConfigRelevance(build, null, { relevantOnly: false, searchQuery: query });
      expect(res.byId.conditionEmpowered, `query "${query}"`).toMatchObject({
        matchesSearch: true,
        visible: true,
      });
    }
  });

  it('never exposes conditionBoosted or conditionEmpowered on PoE 1 builds even with relevantOnly: false and rawInputs', () => {
    const build = createEmptyBuild('poe1');
    build.config.rawInputs = { conditionBoosted: true, conditionEmpowered: true };
    const res = analyzeConfigRelevance(build, null, { relevantOnly: false });
    expect(res.byId.conditionBoosted).toBeUndefined();
    expect(res.byId.conditionEmpowered).toBeUndefined();

    mockStore.build = build;
    mockStore.locale = 'en';
    mockStore.calc = calculateBuild(build);
    const html = renderToStaticMarkup(createElement(ConfigTab));
    expect(html).not.toContain('config-conditionBoosted');
    expect(html).not.toContain('config-conditionEmpowered');
  });

  it.each(boostedLabels)(
    'renders conditionBoosted and implied active conditionEmpowered in %s with immutable rawInputs updates',
    (locale, boostedLabel, impliedBadge) => {
      const build = createEmptyBuild('poe2');
      build.config.rawInputs = Object.freeze({ conditionBoosted: true, enemyDistance: 20 });
      const originalRaw = build.config.rawInputs;

      const rel = analyzeConfigRelevance(build, null, { relevantOnly: true });
      expect(rel.byId.conditionBoosted).toMatchObject({ relevant: true, visible: true, isCustomized: true });
      expect(rel.byId.conditionEmpowered).toMatchObject({ relevant: true, visible: true, isCustomized: false });

      mockStore.build = build;
      mockStore.locale = locale;
      mockStore.calc = calculateBuild(build);
      mockStore.updateConfig.mockClear();

      let rendered: ReactNode;
      function Probe() {
        rendered = ConfigTab();
        return rendered;
      }
      const html = renderToStaticMarkup(createElement(Probe));
      expect(html).toContain(boostedLabel);
      expect(html).toContain(impliedBadge);
      expect(html).toContain('data-testid="config-conditionEmpowered-boosted-badge"');
      expect(html).toMatch(/data-testid="config-conditionBoosted"[^>]*checked=""/);
      const empoweredTag = html.match(/<input[^>]*data-testid="config-conditionEmpowered"[^>]*>/)?.[0] ?? '';
      expect(empoweredTag).toContain('checked=""');
      expect(empoweredTag).toContain('disabled=""');
      const empoweredInput = findInputByTestId(rendered, 'config-conditionEmpowered');
      expect(empoweredInput).toMatchObject({ checked: true, disabled: true });

      const boostedInput = findInputByTestId(rendered, 'config-conditionBoosted');
      expect(boostedInput).toBeDefined();
      (boostedInput!.onChange as (event: { target: { checked: boolean } }) => void)({
        target: { checked: false },
      });
      const update = mockStore.updateConfig.mock.calls[0]![0] as Partial<Build['config']>;
      expect(update).toEqual({ rawInputs: { conditionBoosted: false, enemyDistance: 20 } });
      expect(update.rawInputs).not.toBe(originalRaw);
      expect(originalRaw.conditionBoosted).toBe(true);
    },
  );

  it.each(empoweredLabels)(
    'renders standalone conditionEmpowered in %s and updates rawInputs immutably',
    (locale, empoweredLabel) => {
      const build = createEmptyBuild('poe2');
      build.config.rawInputs = Object.freeze({ conditionEmpowered: true, enemyDistance: 20 });
      const originalRaw = build.config.rawInputs;

      mockStore.build = build;
      mockStore.locale = locale;
      mockStore.calc = calculateBuild(build);
      mockStore.updateConfig.mockClear();

      let rendered: ReactNode;
      function Probe() {
        rendered = ConfigTab();
        return rendered;
      }
      const html = renderToStaticMarkup(createElement(Probe));
      expect(html).toContain(empoweredLabel);
      expect(html).not.toContain('config-conditionEmpowered-boosted-badge');
      expect(html).toMatch(/data-testid="config-conditionEmpowered"[^>]*checked=""/);
      expect(html).not.toMatch(/data-testid="config-conditionEmpowered"[^>]*disabled=""/);

      const empoweredInput = findInputByTestId(rendered, 'config-conditionEmpowered');
      expect(empoweredInput).toBeDefined();
      (empoweredInput!.onChange as (event: { target: { checked: boolean } }) => void)({
        target: { checked: false },
      });
      const update = mockStore.updateConfig.mock.calls[0]![0] as Partial<Build['config']>;
      expect(update).toEqual({ rawInputs: { conditionEmpowered: false, enemyDistance: 20 } });
      expect(update.rawInputs).not.toBe(originalRaw);
      expect(originalRaw.conditionEmpowered).toBe(true);
    },
  );
});

describe('ConfigTab & configRelevance Chinese label hygiene', () => {
  const redundantEnglishParentheticalRe =
    /\((?:Power Charges|Frenzy Charges|Endurance Charges|Frozen|Chilled|Ignited|Bleeding|Poisoned|Cursed|Maimed|Crushed|Scorched|Brittle|Electrocuted|Full Life|Armour|Evasion|Fire Res %|Cold Res %|Ltng\. Res %|Chaos Res %|Consecrated Ground|Flask Effect|Leeched Recently|Killed Recently|Crit Recently|Warcry Recently|Have Totem|Channelling|Brand Attached|Banner Planted|Summoned Minions|Point Blank|Far Shot|Rage|Fortify|Guard Skill|Major|Minor|Trinity|Mountain's Teachings|Combo|Elusive|Sigil of Power|None|PoB 完整[对對][齐齊]|Spirit & Charge Mechanics|Martial Artist)\b/;

  it.each(['poe1', 'poe2'] as const)(
    'strips redundant parenthetical English translations from %s zh-CN and zh-TW descriptors while keeping English search working',
    (game) => {
      const build = createEmptyBuild(game);
      if (game === 'poe2') {
        build.ascendancyId = 'Martial Artist';
        build.skills = [
          {
            id: 'sg-trinity',
            label: 'Spirit Buffs',
            enabled: true,
            gems: [{ instanceId: 'g-trinity', gemId: 'poe2_trinity', level: 20, quality: 0, enabled: true }],
          },
        ];
      }

      const result = analyzeConfigRelevance(build, null, { relevantOnly: false });
      expect(result.controls.length).toBeGreaterThan(30);

      for (const ctrl of result.controls) {
        expect(ctrl.labelZhCn, `${game}:${ctrl.id} labelZhCn`).not.toMatch(redundantEnglishParentheticalRe);
        expect(ctrl.labelZhTw, `${game}:${ctrl.id} labelZhTw`).not.toMatch(redundantEnglishParentheticalRe);
        expect(ctrl.labelZhCn, `${game}:${ctrl.id} Worthy Foe`).not.toContain('Worthy Foe');
        expect(ctrl.labelZhTw, `${game}:${ctrl.id} Worthy Foe`).not.toContain('Worthy Foe');
      }

      // English search queries still match every cleaned control via labelEn & keywords
      const englishQueries: Array<[string, string]> = [
        ['Power Charge', 'powerCharges'],
        ['Frenzy Charge', 'frenzyCharges'],
        ['Endurance Charge', 'enduranceCharges'],
        ['Frozen', 'enemyFrozen'],
        ['Crit Recently', 'critRecently'],
        ['Full Life', 'conditionFullLife'],
        ['Armour', 'enemyArmour'],
        ['Evasion', 'enemyEvasion'],
        ['Fire Res', 'enemyFireResist'],
        ['Consecrated Ground', 'onConsecratedGround'],
        ['Point Blank', 'enemyDistance'],
        ['Warcry Recently', 'usedWarcryRecently'],
        ['Have Totem', 'haveTotem'],
        ['Worthy Foe', 'enemyTaunted'],
        ['Sigil of Power', 'sigilOfPowerStages'],
      ];

      for (const [query, expectedId] of englishQueries) {
        const searched = analyzeConfigRelevance(build, null, {
          relevantOnly: false,
          searchQuery: query,
        });
        expect(searched.byId[expectedId]?.visible, `${game} query "${query}" -> ${expectedId}`).toBe(true);
      }
    },
  );

  it('reveals PoE 2 Bloodwell charges control when Cradle of Blood / Bloodwell is equipped or customized', () => {
    const build = createEmptyBuild('poe2');
    expect(analyzeConfigRelevance(build, null).byId.bloodwellChargesConsumed?.visible).toBe(false);

    build.items.mana = {
      id: 'mana',
      name: 'Cradle of Blood',
      baseName: 'Anemic Flask',
      rarity: 'UNIQUE',
      quality: 0,
      slotType: 'Flask 2',
      implicits: [],
      explicits: ['Consumes all charges when used to grant Bloodwell for 10 seconds'],
    };
    build.equipped['Flask 2'] = 'mana';
    const relevant = analyzeConfigRelevance(build, null).byId.bloodwellChargesConsumed;
    expect(relevant).toMatchObject({
      relevant: true,
      visible: true,
      labelEn: 'Flask charges consumed for Bloodwell',
      labelZhCn: '血井消耗的药剂充能数',
      labelZhTw: '鮮血之井消耗的藥劑充能數',
    });

    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      mockStore.locale = locale;
      mockStore.build = build;
      mockStore.calc = calculateBuild(build);
      const html = renderToStaticMarkup(createElement(ConfigTab));
      expect(html).toContain('data-testid="config-bloodwellChargesConsumed"');
      if (locale !== 'en') expect(html).not.toContain('Flask charges consumed for Bloodwell');
    }
  });
});

describe('Ally in Presence and Companion in Presence config relevance (#62)', () => {
  const version = '999_62';
  beforeAll(() => {
    const treeUrl = new URL('../../public/data/poe2-tree-1_0.json', import.meta.url);
    const tree = hydrateCompactTree(JSON.parse(readFileSync(treeUrl, 'utf8')));
    registerTreeData({ ...tree, version, isOfficialFull: false });
    const runesUrl = new URL('../../public/data/poe2-runes.json', import.meta.url);
    registerPoe2RunesData(JSON.parse(readFileSync(runesUrl, 'utf8')));
  });

  it('surfaces allyInPresence for #37872 Presence Present, active allies, party mods, and socketed PoE 2 runes', () => {
    const base = createEmptyBuild('poe2');
    base.tree.treeVersion = version;
    expect(analyzeConfigRelevance(base, null, { relevantOnly: true }).byId.allyInPresence).toMatchObject({
      section: 'combat',
      relevant: false,
      visible: false,
      isCustomized: false,
    });

    // 1. #37872 Presence Present ("while you have an Ally in your Presence")
    const withPassive: Build = {
      ...base,
      tree: { ...base.tree, allocatedNodeIds: [37872] },
    };
    expect(getTreeForGame('poe2', version).nodes[37872]?.name.en).toBe('Presence Present');
    expect(analyzeConfigRelevance(withPassive, null, { relevantOnly: true }).byId.allyInPresence).toMatchObject({
      section: 'combat',
      relevant: true,
      visible: true,
    });

    // 2. Active ally in calc.allies
    const calcWithAlly = calculateBuild(base);
    calcWithAlly.allies = [
      {
        id: 'sg1:g1',
        groupId: 'sg1',
        gemInstanceId: 'g1',
        gemId: 'poe2_tamebeast',
        name: { en: 'Tame Beast', zh: '驯服野兽', zhTw: '馴服野獸' },
        kind: 'companion',
        level: 20,
        effectiveLevel: 20,
        quality: 0,
        sourceKind: 'gem',
        activeCount: 1,
        includeInFullDps: false,
        isMainSkill: false,
        perUnitDps: 1200,
        totalDps: 1200,
        hitDps: 1200,
        dotDps: 0,
        bleedDps: 0,
        igniteDps: 0,
        poisonDps: 0,
        averageHit: 800,
        speed: 1.5,
        critChance: 5,
        critMultiplier: 200,
        hitChance: 100,
        life: 6500,
        energyShield: 0,
        armour: 500,
        evasion: 400,
        physDamageReduction: 12,
        blockChance: 0,
        spellBlockChance: 0,
        fireResist: 40,
        fireMaxResist: 75,
        coldResist: 40,
        coldMaxResist: 75,
        lightningResist: 40,
        lightningMaxResist: 75,
        chaosResist: 0,
        chaosMaxResist: 75,
        lifeRegen: 65,
        movementSpeedPct: 100,
        effectiveHitPool: 9000,
        maxHitTaken: { Physical: 7000, Fire: 10000, Cold: 10000, Lightning: 10000, Chaos: 6500 },
        supportGems: [],
      },
    ];
    expect(analyzeConfigRelevance(base, calcWithAlly, { relevantOnly: true }).byId.allyInPresence).toMatchObject({
      relevant: true,
      visible: true,
    });

    // 3. Imported party mods
    const withParty: Build = {
      ...base,
      config: {
        ...base.config,
        importedPartyMods: [
          { name: 'Damage', type: 'INC', value: 25, flags: 0, keywordFlags: 0, source: 'Party' },
        ],
      },
    };
    expect(analyzeConfigRelevance(withParty, null, { relevantOnly: true }).byId.allyInPresence).toMatchObject({
      relevant: true,
      visible: true,
    });

    // 4. Socketed PoE 2 rune granting Ally/Presence stat line (Bear Idol in Sceptre)
    const withRune: Build = {
      ...base,
      items: {
        sceptre1: {
          id: 'sceptre1',
          name: 'Test Sceptre',
          baseName: 'Rattling Sceptre',
          rarity: 'RARE',
          quality: 0,
          slotType: 'Weapon 1',
          implicits: [],
          explicits: [],
          runes: ['Bear Idol'],
        },
      },
      equipped: { 'Weapon 1': 'sceptre1' },
    };
    expect(analyzeConfigRelevance(withRune, null, { relevantOnly: true }).byId.allyInPresence).toMatchObject({
      relevant: true,
      visible: true,
    });

    // 5. Trilingual search queries match allyInPresence
    for (const query of ['友军在场', '友軍在場', '友方在場', 'Ally in your Presence', '慑魂英气', 'NearbyAlly']) {
      const searched = analyzeConfigRelevance(base, null, { relevantOnly: false, searchQuery: query });
      expect(searched.byId.allyInPresence, query).toMatchObject({
        matchesSearch: true,
        visible: true,
      });
    }
  });

  it('surfaces companionInPresence on PoE 2 Companion builds and hides it on PoE 1', () => {
    const poe2 = createEmptyBuild('poe2');
    expect(analyzeConfigRelevance(poe2, null, { relevantOnly: true }).byId.companionInPresence).toMatchObject({
      section: 'combat',
      game: 'poe2',
      relevant: false,
      visible: false,
    });

    poe2.config.customMods = '30% increased Damage while your Companion is in your Presence';
    expect(analyzeConfigRelevance(poe2, null, { relevantOnly: true }).byId.companionInPresence).toMatchObject({
      section: 'combat',
      game: 'poe2',
      relevant: true,
      visible: true,
    });

    const poe1 = createEmptyBuild('poe1');
    poe1.config.customMods = '30% increased Damage while your Companion is in your Presence';
    expect(analyzeConfigRelevance(poe1, null, { relevantOnly: false }).byId.companionInPresence).toBeUndefined();
  });

  it('renders ConfigTab allyInPresence and companionInPresence controls with testids across locales', () => {
    const build = createEmptyBuild('poe2');
    build.tree.treeVersion = version;
    build.tree.allocatedNodeIds = [37872];
    build.config.customMods = '30% increased Damage while your Companion is in your Presence';
    const calc = calculateBuild(build);
    calc.allyPresence = {
      allyInPresence: true,
      effectiveNearbyAllies: 2,
      isAutoDefault: true,
      autoDetectedAllyCount: 2,
      autoSources: [{ en: 'Tame Beast', zh: '驯服野兽', zhTw: '馴服野獸' }],
      hasCompanion: true,
      companionInPresence: true,
      isCompanionAutoDefault: true,
    };
    mockStore.build = build;
    mockStore.calc = calc;
    for (const [locale, allyLabel, compLabel, autoPill] of [
      ['en', 'Ally in your Presence (Nearby Allies)', 'Companion in your Presence', 'Auto ON'],
      ['zh-CN', '友军在场（存在范围内有友军）', '伙伴在场（存在范围内有伙伴）', '自动已开启'],
      ['zh-TW', '友軍在場（存在範圍內有友軍）', '夥伴在場（存在範圍內有夥伴／盟友）', '自動已開啟'],
    ] as const) {
      mockStore.locale = locale;
      const html = renderToStaticMarkup(createElement(ConfigTab));
      expect(html).toContain('data-testid="config-ally-in-presence"');
      expect(html).toContain('data-testid="config-nearby-allies-count"');
      expect(html).toContain('data-testid="config-companion-in-presence"');
      expect(html).toContain(allyLabel);
      expect(html).toContain(compLabel);
      expect(html).toContain(autoPill);
    }
  });

  it('gates PoE 2 bannerPlanted relevance on Weapon Set III unlock while keeping unlocked WS3 Banners visible on Set I', () => {
    const poe2Tree10 = JSON.parse(
      readFileSync(new URL('../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'),
    ) as CompactTreePayload;
    const poe2Gems = JSON.parse(
      readFileSync(new URL('../../public/data/poe2-gems.json', import.meta.url), 'utf8'),
    ) as CompactGemsPayload;
    registerTreeData(hydrateCompactTree(poe2Tree10));
    registerGemsData('poe2', poe2Gems);

    const base = createEmptyBuild('poe2');
    base.classId = 'Duelist';
    base.ascendancyId = 'Master at Arms';
    base.activeWeaponSet = 1;
    base.tree.treeVersion = '1_0';
    base.tree.allocatedNodeIds = [50986];
    base.tree.weaponSet3NodeIds = [6623];
    base.skills = [{
      id: 'sg-banner',
      label: 'Defiance Banner',
      enabled: true,
      weaponSets: [3],
      gems: [{ instanceId: 'g-banner', gemId: 'poe2_defiancebanner', level: 20, quality: 0, enabled: true }],
    }];

    const lockedAnalysis = analyzeConfigRelevance(base, calculateBuild(base));
    expect(lockedAnalysis.byId.bannerPlanted).toMatchObject({
      mechanicallyRelevant: false,
      relevant: false,
      visible: false,
      isCustomized: false,
    });

    // Customized bannerPlanted remains surfaced so the user can inspect or uncheck it, while
    // mechanicallyRelevant explicitly stays false for a locked Set III-only Banner.
    const lockedCustomized = structuredClone(base);
    lockedCustomized.config.rawInputs = { bannerPlanted: true };
    expect(analyzeConfigRelevance(lockedCustomized, calculateBuild(lockedCustomized)).byId.bannerPlanted)
      .toMatchObject({ mechanicallyRelevant: false, relevant: true, visible: true, isCustomized: true });

    // Unlocked via Manifold Master (50042) keeps bannerPlanted mechanically relevant & visible on Set I.
    const unlocked = structuredClone(base);
    unlocked.tree.allocatedNodeIds = [50986, 62386, 34463, 50042];
    expect(analyzeConfigRelevance(unlocked, calculateBuild(unlocked)).byId.bannerPlanted)
      .toMatchObject({ mechanicallyRelevant: true, relevant: true, visible: true });

    // A locked Set III Banner alongside an active Set I Banner keeps bannerPlanted mechanically relevant.
    const mixed = structuredClone(base);
    mixed.skills.push({
      id: 'sg-banner-ws1',
      label: 'War Banner',
      enabled: true,
      weaponSets: [1],
      gems: [{ instanceId: 'g-banner-ws1', gemId: 'poe2_warbanner', level: 20, quality: 0, enabled: true }],
    });
    expect(analyzeConfigRelevance(mixed, calculateBuild(mixed)).byId.bannerPlanted)
      .toMatchObject({ mechanicallyRelevant: true, relevant: true, visible: true });
  });
});

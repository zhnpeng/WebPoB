import { readFileSync } from 'node:fs';
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Locale, SkillGroup } from '@webpob/core';
import { createEmptyBuild, hydrateCompactTree, registerGemsData, registerTreeData } from '@webpob/data';
import * as calculator from '@webpob/calc';
import { SidebarStats } from '../../components/SidebarStats';
import * as worker from '../../workers/calcWorkerClient';
import { createEmptyCalcOutput } from '../emptyCalcOutput';
import { findZeroDpsMainSkillSwitchCandidate, pickBestDpsSkillForActiveWeaponSet } from '../skillsDpsAndSpectre';

const store = vi.hoisted(() => ({
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  locale: 'en' as Locale,
  calcReady: true,
  dataLoading: false,
  treeRevision: 0,
  transformBuild: vi.fn<(update: (build: Build) => Build) => void>(),
}));
vi.mock('../../store/useWebPobStore', () => ({
  useWebPobStore: Object.assign(() => store, { getState: () => store }),
}));
vi.mock('../../components/BuildInspector', () => ({ useBuildInspector: () => vi.fn() }));
vi.mock('@webpob/calc/diagnostics', () => ({ analyzeBuildDiagnostics: () => [] }));

const data = (file: string) => JSON.parse(readFileSync(new URL(`../../../public/data/${file}.json`, import.meta.url), 'utf8'));
let buffCalc: CalcOutput;
beforeAll(() => {
  registerTreeData(hydrateCompactTree(data('poe2-tree-1_0')));
  registerGemsData('poe2', data('poe2-gems'));
  buffCalc = calculator.calculateBuild(duelist());
});

function group(id: string, ...gemIds: string[]): SkillGroup {
  return {
    id, label: id, enabled: true,
    gems: gemIds.map((gemId, i) => ({ instanceId: `${id}-${i}`, gemId, level: 19, quality: 0, enabled: true })),
  };
}

function duelist(): Build {
  const build = createEmptyBuild('poe2');
  return {
    ...build, classId: 'Duelist', ascendancyId: 'Master at Arms', level: 90,
    tree: { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [50986] },
    equipped: { 'Weapon 1': 'sword' },
    items: {
      sword: {
        id: 'sword', name: 'Broad Sword', baseName: 'Broad Sword', rarity: 'NORMAL',
        slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
        weaponStats: { weaponType: 'Sword', twoHanded: false, physicalMin: 100, physicalMax: 100, attacksPerSecond: 1.5, critChance: 5 },
      },
    },
    config: { ...build.config, enemyArmour: 0, enemyEvasion: 0, useFrenzyCharges: true, frenzyCharges: 2 },
    mainSkillGroupId: 'sg_1',
    skills: [group('sg_1', 'poe2_bloodofthearena'), group('sg_6', 'poe2_engage'), group('sg_7', 'poe2_eviscerate')],
  };
}

beforeEach(() => {
  store.locale = 'en';
  store.build = duelist();
  store.calc = { ...buffCalc, offence: { ...buffCalc.offence } };
  store.transformBuild.mockReset().mockImplementation(update => {
    store.build = update(store.build);
    store.calc = calculator.calculateBuild(store.build);
  });
});
afterEach(() => { vi.restoreAllMocks(); });

const bannerId = 'sidebar-zero-dps-switch-banner';
const buttonId = 'sidebar-auto-pick-dps-btn';
type Click = () => Promise<void>;

// Capture the actual callback during SSR, before React strips event props from the HTML.
function findClick(node: ReactNode): Click | undefined {
  if (Array.isArray(node)) return node.map(findClick).find(Boolean);
  if (!isValidElement<{ 'data-testid'?: string; children?: ReactNode; onClick?: Click }>(node)) return;
  return node.props['data-testid'] === buttonId ? node.props.onClick : findClick(node.props.children);
}

function renderSidebar() {
  let click: Click | undefined;
  function Probe() {
    const sidebar = SidebarStats();
    click = findClick(sidebar);
    return sidebar;
  }
  const html = renderToStaticMarkup(createElement(Probe));
  return { html, click };
}

function expectNoSwitch() {
  expect(findZeroDpsMainSkillSwitchCandidate(store.build, store.calc.offence)).toBeNull();
  const { html, click } = renderSidebar();
  expect(html).not.toContain(bannerId);
  expect(html).not.toContain(buttonId);
  expect(click).toBeUndefined();
}

describe('Issue #42 sidebar main skill switch', () => {
  it.each([
    ['en', 'Blood of the Arena', 'Selected main skill is a buff/utility skill (0 DPS)', 'Switch to DPS Skill', 'Selected main skill is inactive on this weapon set'],
    ['zh-CN', '斗场之血', '当前主技能为增益/辅助技能（0 DPS）', '切换输出技能', '当前主技能未在当前武器组启用'],
    ['zh-TW', '競技場之血', '目前主技能為增益／輔助技能（0 DPS）', '切換輸出技能', '目前主技能未在目前武器組啟用'],
  ] as const)('explains zero DPS and switches from the buff to Eviscerate in %s', async (locale, name, hint, label, inactive) => {
    store.locale = locale;
    const calculate = vi.spyOn(calculator, 'calculateBuild');
    const batch = vi.spyOn(worker, 'calculateBatchInWorker');
    expect(store.calc.offence.totalDps).toBe(0);
    expect(findZeroDpsMainSkillSwitchCandidate(store.build, store.calc.offence)).toBe('utility');
    const { html, click } = renderSidebar();
    expect(html).toContain(name);
    expect(html).toContain(`data-testid="${bannerId}"`);
    expect(html).toContain(`data-testid="${buttonId}"`);
    const bannerText = html.split(`data-testid="${bannerId}"`)[1]!.split('</div>')[0]!
      .replace(/^[^>]*>/, '').replace(/<[^>]+>/g, '');
    expect(bannerText).toBe(hint + label);
    if (locale !== 'en') expect(bannerText.replaceAll('DPS', '')).not.toMatch(/[a-z]/i);
    expect(calculate).not.toHaveBeenCalled();
    expect(batch).not.toHaveBeenCalled();
    expect(click).toBeDefined();
    await click!();
    expect(batch).toHaveBeenCalledOnce();
    expect(store.transformBuild).toHaveBeenCalledOnce();
    expect(store.build.mainSkillGroupId).toBe('sg_7');
    expect(store.calc.offence.mainSkillName.en).toBe('Eviscerate');
    expect(store.calc.offence.totalDps).toBeGreaterThan(0);
    expectNoSwitch();

    store.build.skills[2]!.weaponSets = [2];
    store.calc = createEmptyCalcOutput(store.build);
    expect(findZeroDpsMainSkillSwitchCandidate(store.build, store.calc.offence)).toBe('inactive-weapon-set');
    expect(renderSidebar().html).toContain(inactive);
  });

  it('does not offer disabled, inactive, support-only or utility groups', () => {
    store.build.skills = [
      store.build.skills[0]!,
      { ...group('disabled', 'poe2_eviscerate'), enabled: false },
      { ...group('other-set', 'poe2_spark'), weaponSets: [2, 3] },
      { ...group('swap', 'poe2_engage'), slot: 'Weapon 1 Swap' },
      group('curse', 'poe2_despair'), group('banner', 'poe2_warbanner'),
      group('support', 'poe2_rapidattackssupport'), group('disabled-gem', 'poe2_spark'),
    ];
    store.build.skills.at(-1)!.gems[0]!.enabled = false;
    expectNoSwitch();
    store.build.skills = [store.build.skills[0]!];
    expectNoSwitch();
  });

  it('does not label a zero-hit damage skill as a buff or warn for real Incinerate ignite', () => {
    store.build.mainSkillGroupId = 'sg_7';
    store.calc = createEmptyCalcOutput(store.build);
    expectNoSwitch();
    store.build.skills.push(group('dot', 'poe2_incinerate'));
    store.build.mainSkillGroupId = 'dot';
    store.calc = calculator.calculateBuild(store.build);
    expect(store.calc.offence.totalDps).toBe(0);
    expect(store.calc.offence.igniteDps).toBeGreaterThan(0);
    expectNoSwitch();
  });

  it.each(['totalDps', 'igniteDps', 'bleedDps', 'poisonDps', 'dotDps'])('suppresses the hint for positive %s even on a buff', field => {
    store.calc.offence = { ...store.calc.offence, [field]: 1 };
    expectNoSwitch();
  });

  it('keeps the active weapon set and selects the correct 1-based active effect in one edit', async () => {
    store.build.skills = [
      store.build.skills[0]!,
      { ...group('swap', 'poe2_eviscerate'), weaponSets: [2] },
      { ...group('third', 'poe2_eviscerate'), slot: 'Weapon 1 Set 3' },
      { ...group('mixed', 'poe2_despair', 'poe2_engage'), mainActiveSkillIndex: 1, weaponSets: [1] },
    ];
    const original = store.build;
    await renderSidebar().click!();
    expect(store.transformBuild).toHaveBeenCalledOnce();
    expect(store.build.activeWeaponSet).toBe(1);
    expect(store.build.mainSkillGroupId).toBe('mixed');
    expect(store.build.skills.at(-1)!.mainActiveSkillIndex).toBe(2);
    expect(original.skills.at(-1)!.mainActiveSkillIndex).toBe(1);
    expect(store.calc.offence.mainSkillName.en).toBe('Engage');
    expect(store.calc.offence.totalDps).toBeGreaterThan(0);
  });

  it('leaves the build untouched when no alternative deals damage or an edit supersedes the click', async () => {
    vi.spyOn(worker, 'calculateBatchInWorker').mockResolvedValueOnce({ 0: store.calc, 1: store.calc });
    expect(await pickBestDpsSkillForActiveWeaponSet(store.build, store.locale)).toBeNull();
    const pending = renderSidebar().click!();
    store.build = { ...store.build, level: 91 };
    await pending;
    expect(store.transformBuild).not.toHaveBeenCalled();
  });

  it('also switches a zero-DPS PoE 1 aura to Arc', async () => {
    store.build = {
      ...createEmptyBuild('poe1'), mainSkillGroupId: 'aura',
      skills: [group('aura', 'poe1_grace'), group('spell', 'poe1_arc')],
    };
    store.calc = createEmptyCalcOutput(store.build);
    await renderSidebar().click!();
    expect(store.build.mainSkillGroupId).toBe('spell');
    expect(store.calc.offence.totalDps).toBeGreaterThan(0);
    expectNoSwitch();
  });

  it('pins candidates to the active weapon set during scoring so swap-only bow damage does not beat Weapon Set I Engage', async () => {
    store.build.items.bow2 = {
      id: 'bow2',
      name: 'Swap Bow',
      baseName: 'Warmonger Bow',
      rarity: 'RARE',
      slotType: 'Weapon 1 Swap',
      quality: 0,
      implicits: [],
      explicits: ['Adds 200 to 300 Physical Damage'],
      weaponStats: { weaponType: 'Bow', twoHanded: true, physicalMin: 250, physicalMax: 400, attacksPerSecond: 1.4, critChance: 5 },
    };
    store.build.equipped['Weapon 1 Swap'] = 'bow2';
    store.build.skills = [
      store.build.skills[0]!,
      { ...group('gas', 'poe2_gasarrow'), weaponSets: [1, 2] },
      { ...group('engage', 'poe2_engage'), weaponSets: [1, 2] },
    ];
    await renderSidebar().click!();
    expect(store.build.mainSkillGroupId).toBe('engage');
    // Original weaponSets must remain untouched on the returned build
    expect(store.build.skills.find(g => g.id === 'engage')?.weaponSets).toEqual([1, 2]);
    expect(store.calc.offence.mainSkillName.en).toBe('Engage');
    expect(store.calc.offence.totalDps).toBeGreaterThan(0);
  });

  it('detects and selects a damaging active skill sharing the same group as the selected buff', async () => {
    store.build.skills = [
      { ...group('shared', 'poe2_bloodofthearena', 'poe2_eviscerate'), mainActiveSkillIndex: 1, weaponSets: [1] },
      { ...group('other', 'poe2_engage'), weaponSets: [1] },
    ];
    store.build.mainSkillGroupId = 'shared';
    store.calc = calculator.calculateBuild(store.build);
    expect(findZeroDpsMainSkillSwitchCandidate(store.build, store.calc.offence)).toBe('utility');
    await renderSidebar().click!();
    expect(store.build.mainSkillGroupId).toBe('shared');
    expect(store.build.skills[0]!.mainActiveSkillIndex).toBe(2);
    expect(store.calc.offence.mainSkillName.en).toBe('Eviscerate');
    expect(store.calc.offence.totalDps).toBeGreaterThan(0);
  });

  it('includes bound PoE 2 Spectres and fakeHit ignite-only Incinerate as switchable DPS candidates', async () => {
    const spectreGroup = group('spectre', 'poe2_bindspectre');
    spectreGroup.gems[0]!.skillMinion = 'Metadata/Monsters/VaalMonsters/Zealots/VaalZealotDaggersLightning';
    store.build.skills = [store.build.skills[0]!, spectreGroup];
    expect(findZeroDpsMainSkillSwitchCandidate(store.build, store.calc.offence)).toBe('utility');
    await renderSidebar().click!();
    expect(store.build.mainSkillGroupId).toBe('spectre');

    // Now test Incinerate (totalDps === 0 in showAverage mode, igniteDps > 0)
    store.build.skills = [store.build.skills[0]!, group('incin', 'poe2_incinerate')];
    store.build.mainSkillGroupId = 'sg_1';
    store.calc = createEmptyCalcOutput(store.build);
    expect(findZeroDpsMainSkillSwitchCandidate(store.build, store.calc.offence)).toBe('utility');
    await renderSidebar().click!();
    expect(store.build.mainSkillGroupId).toBe('incin');
    expect(store.calc.offence.igniteDps).toBeGreaterThan(0);
    expectNoSwitch();
  });
});

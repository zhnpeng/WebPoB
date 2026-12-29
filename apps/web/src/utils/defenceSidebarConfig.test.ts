import { Children, createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildEnemyHitConfigPatchFromPreset,
  ENEMY_HIT_RAW_INPUT_KEYS,
  findBossSkillPreset,
  getBossSkillPresetsForGame,
  type Build,
  type BuildConfig,
  type CalcOutput,
  type Locale,
} from '@webpob/core';
import { calculateBuild } from '@webpob/calc';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { createEmptyBuild } from '@webpob/data';
import { localizeText } from '@webpob/i18n';
import { ConfigTab } from '../components/ConfigTab';
import { HitSimulator } from '../components/DefenceMitigationPanel';
import { SidebarStats } from '../components/SidebarStats';

const state = vi.hoisted(() => ({
  locale: 'en' as Locale,
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  calcReady: true,
  dataLoading: false,
  updateConfig: vi.fn<(patch: Partial<BuildConfig>) => void>(),
}));
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => state }));
vi.mock('@webpob/calc/diagnostics', () => ({ analyzeBuildDiagnostics: () => [] }));

function maxHits() {
  const html = renderToStaticMarkup(createElement(SidebarStats));
  expect(html).toContain('sidebar-inspect-ehp');
  const block = html.match(/data-testid="sidebar-max-hit-list"[\s\S]*?<\/dl>/)![0];
  const rows = block.match(/<dt\b[\s\S]*?<\/dd>/g)!;
  expect(rows).toHaveLength(5);
  return { block, rows };
}

function hitSection() {
  const html = renderToStaticMarkup(createElement(ConfigTab));
  return html.match(/<details data-testid="config-enemy-hit-section"[\s\S]*?<\/details>/)![0];
}

function changeSelect(node: ReactNode, id: string, value: string): boolean {
  return Children.toArray(node).some(child => {
    if (!isValidElement<{ children?: ReactNode; 'data-testid'?: string; onChange?: (event: {
      target: { value: string }; currentTarget: { value: string };
    }) => void }>(child)) return false;
    if (child.type !== 'select' || child.props['data-testid'] !== id) {
      return changeSelect(child.props.children, id, value);
    }
    child.props.onChange!({ target: { value }, currentTarget: { value } });
    return true;
  });
}

function changeInput(node: ReactNode, id: string, value: string): boolean {
  return Children.toArray(node).some(child => {
    if (!isValidElement<{ children?: ReactNode; 'data-testid'?: string; onChange?: (event: {
      target: { value: string; valueAsNumber: number }; currentTarget: { value: string; valueAsNumber: number };
    }) => void }>(child)) return false;
    if (typeof child.type === 'function') {
      return changeInput((child.type as (props: unknown) => ReactNode)(child.props), id, value);
    }
    if (child.type !== 'input' || child.props['data-testid'] !== id) {
      return changeInput(child.props.children, id, value);
    }
    const payload = { value, valueAsNumber: value === '' ? NaN : Number(value) };
    child.props.onChange!({ target: payload, currentTarget: payload });
    return true;
  });
}

const copy = {
  en: {
    title: 'Max Hit Taken', weakest: 'Weakest',
    rows: ['Max Phys Hit', 'Max Fire Hit', 'Max Cold Hit', 'Max Lightning Hit', 'Max Chaos Hit'],
    config: 'Incoming Hit &amp; Boss Skill Simulation', active: 'Active', custom: 'Custom Hit',
  },
  'zh-CN': {
    title: '最大单次承伤', weakest: '最弱',
    rows: ['最大物理承伤', '最大火焰承受', '最大冰冷承受', '最大闪电承受', '最大混沌承受'],
    config: '受击伤害与首领技能模拟', active: '已启用', custom: '自定义来伤',
  },
  'zh-TW': {
    title: '最大單次承傷', weakest: '最弱',
    rows: ['最大物理承傷', '最大火焰承受', '最大冰冷承受', '最大閃電承受', '最大混沌承受'],
    config: '受擊傷害與首領技能模擬', active: '已啟用', custom: '自訂來傷',
  },
};

describe.each(['poe1', 'poe2'] as const)('%s defence controls', game => {
  beforeEach(() => {
    state.locale = 'en';
    state.build = createEmptyBuild(game);
    state.calc = calculateBuild(state.build);
    state.updateConfig.mockReset().mockImplementation(patch => {
      state.build.config = { ...state.build.config, ...patch };
    });
  });

  function changeEnemyType(tier: BuildConfig['enemyIsBoss']) {
    function Probe() {
      expect(changeSelect(ConfigTab(), 'config-enemy-type', tier)).toBe(true);
      return null;
    }
    renderToStaticMarkup(createElement(Probe));
    expect(state.build.config.enemyIsBoss).toBe(tier);
  }

  it.each([
    [game === 'poe1' ? 'shaper_ball' : 'poe2_pinnacle_slam', 'None'],
    [game === 'poe1' ? 'uber_shaper_slam' : 'poe2_uber_xesht_hand_slam', 'Guardian'],
  ] as const)('clears %s and keeps Enemy Type %s after reset', (id, tier) => {
    const patch = buildEnemyHitConfigPatchFromPreset(
      { unrelated: true, enemyIsBoss: 'Pinnacle' }, findBossSkillPreset(game, id)!,
      { enemyIsBoss: 'Pinnacle', enemyLevel: 83 },
    );
    expect(patch.rawInputs).toMatchObject({ bossSkillPreset: id, _prePresetEnemyIsBoss: 'Pinnacle' });
    if (id === 'shaper_ball') expect(patch.rawInputs).toMatchObject({ enemyColdPen: 25, enemyColdDamage: 8686 });
    state.build.config = { ...state.build.config, ...patch };
    changeEnemyType(tier);
    expect(state.build.config.rawInputs).toEqual({ unrelated: true });
    expect(hitSection()).toContain('value="default" selected');
    state.updateConfig(buildEnemyHitConfigPatchFromPreset(state.build.config.rawInputs, null, state.build.config));
    expect(state.build.config.enemyIsBoss).toBe(tier);
    expect(state.build.config.rawInputs).toEqual({ unrelated: true });
  });

  it.each(['deleted', 'imported', 'desktop', 'desktop-override', 'custom', 'manual'])('clears saved tiers and preserves %s hit inputs', mode => {
    const retained = {
      unrelated: true,
      ...(mode === 'custom' ? { bossSkillPreset: 'custom' } : {}),
      ...(mode === 'custom' || mode === 'manual' || (mode === 'desktop-override' && game === 'poe1')
        ? { enemyFireDamage: 123, enemyFirePen: 15 }
        : {}),
    };
    const desktopFields: Record<string, string | number | boolean> = (mode === 'desktop' || mode === 'desktop-override') && game === 'poe1'
      ? { presetBossSkills: 'Shaper Ball', enemyDamageRollRange: 70, enemyDamageType: 'SpellProjectile' }
      : {};
    const raw = {
      ...retained, ...desktopFields, enemyIsBoss: 'Uber', ...(mode === 'imported' ? {} : { __enemyIsUber: true }),
      _prePresetEnemyLevel: 83, _prePresetEnemyIsBoss: 'Pinnacle', _prePresetRawEnemyIsBoss: 'Uber',
    };
    state.build.config = { ...state.build.config, enemyIsBoss: 'Pinnacle', rawInputs: raw };
    changeEnemyType(mode === 'desktop' ? 'None' : 'Guardian');
    expect(state.build.config.rawInputs).toEqual(retained);
    expect(raw.enemyIsBoss).toBe('Uber');
  });

  it('recognizes Desktop boss skills only in PoE 1, displays evaluated damage & category, and preserves Desktop source on numeric overrides', () => {
    const raw = { presetBossSkills: 'Shaper Ball', enemyIsBoss: 'Uber', enemyDamageRollRange: 1 };
    state.build.config = { ...state.build.config, enemyLevel: 85, rawInputs: raw };
    const renderSimulator = () => renderToStaticMarkup(createElement(HitSimulator, { ...state, defence: state.calc.defence }));
    const selected = game === 'poe1' ? 'desktop:Shaper Ball' : 'default';
    expect(hitSection()).toContain(`value="${selected}" selected`);
    expect(hitSection().includes('config-enemy-hit-reset')).toBe(game === 'poe1');
    expect(renderSimulator()).toContain(`value="${selected}" selected`);
    expect(renderSimulator().includes('calcs-hit-reset-btn')).toBe(game === 'poe1');
    if (game === 'poe1') {
      expect(hitSection()).toContain('10,112');
      expect(renderSimulator()).toContain('10,112');
      expect(hitSection()).toContain('value="SpellProjectile" selected');
      expect(renderSimulator()).toContain('value="SpellProjectile" selected');
    }
    state.build.config.rawInputs = { ...raw, enemyColdPen: 15 };
    if (game === 'poe1') {
      expect(hitSection()).toContain('value="desktop:Shaper Ball" selected');
      expect(renderSimulator()).toContain('value="desktop:Shaper Ball" selected');
      expect(renderSimulator()).toContain('Custom Override');
      expect(renderSimulator()).toContain('10,112');
    } else {
      expect(renderSimulator()).toContain('value="custom" selected');
    }
    if (game === 'poe1') {
      state.build.config.rawInputs = { presetBossSkills: 'Shaper Ball', enemyIsBoss: 'Uber', enemyHitRollMode: 'Max' };
      expect(hitSection()).toContain('15,622');
      expect(renderSimulator()).toContain('15,622');
      state.build.config.rawInputs = { presetBossSkills: 'Shaper Ball', enemyIsBoss: 'Uber', enemyHitRollMode: 'Min' };
      expect(hitSection()).toContain('11,546');
      expect(renderSimulator()).toContain('11,546');
      state.build.config.rawInputs = { presetBossSkills: 'Shaper Beam', enemyIsBoss: 'Uber' };
      expect(hitSection()).toContain('value="desktop:Shaper Beam" selected');
      expect(hitSection()).toContain('value="DamageOverTime" selected');
      expect(renderSimulator()).toContain('value="desktop:Shaper Beam" selected');
      expect(renderSimulator()).toContain('value="DamageOverTime" selected');
    }
    state.build.config.rawInputs = { presetBossSkills: 'None' };
    expect(hitSection()).not.toContain('config-enemy-hit-reset');
    expect(renderSimulator()).not.toContain('calcs-hit-reset-btn');
  });

  it.each([true, false])('switches Hit Category with preset penetration present = %s', hasPen => {
    const id = hasPen
      ? game === 'poe1' ? 'atziri_flameblast' : 'poe2_arbiter_flame_corridor'
      : game === 'poe1' ? 'exarch_incineration' : 'poe2_pinnacle_slam';
    const preset = findBossSkillPreset(game, id)!;
    const expectsPen = Boolean(preset.penetration?.Fire);
    const patch = buildEnemyHitConfigPatchFromPreset({}, preset);
    state.build.config = { ...state.build.config, ...patch };
    const props = { ...state, defence: state.calc.defence };
    expect(renderToStaticMarkup(createElement(HitSimulator, props))).toContain('calcs-custom-hit-toggle" aria-expanded="false"');
    // Change the select during the first render so React re-renders the same
    // simulator with its existing drawer state, as it would after a user edit.
    function Probe() {
      const controls = HitSimulator(props);
      if (state.build.config.rawInputs?.bossSkillPreset) {
        expect(changeSelect(controls, 'calcs-hit-category-select', 'Projectile')).toBe(true);
      }
      return controls;
    }
    const html = renderToStaticMarkup(createElement(Probe));
    expect(state.build.config.rawInputs).not.toHaveProperty('bossSkillPreset');
    expect(state.build.config.rawInputs?.enemyDamageType).toBe('Projectile');
    expect(html).toContain(`calcs-custom-hit-toggle" aria-expanded="${expectsPen}"`);
    if (expectsPen) expect(html).toMatch(/calcs-custom-pen-fire"[^>]*value="8"/);
    else expect(html).not.toContain('calcs-custom-pen-fire');
  });

  it.each(['zh-CN', 'zh-TW', 'en'] as const)('renders localized preset source badge and reference notice cleanly in Configuration (%s)', locale => {
    state.locale = locale;
    const refId = game === 'poe1' ? 'exarch_incineration' : 'poe2_arbiter_flame_corridor';
    const refPatch = buildEnemyHitConfigPatchFromPreset({}, findBossSkillPreset(game, refId)!);
    state.build.config = { ...state.build.config, ...refPatch, rawInputs: { ...refPatch.rawInputs, enemyFirePen: 15 } };
    const refSection = hitSection();
    expect(refSection).toContain('data-testid="config-boss-preset-source"');
    expect(refSection).toContain('data-testid="config-reference-preset-notice"');
    expect(refSection).toContain({ en: 'Reference', 'zh-CN': '参考压测', 'zh-TW': '參考壓測' }[locale]);
    // Legacy fabricated 15% Fire Pen is stripped in Configuration input value
    expect(refSection).toMatch(/config-enemy-pen-fire"[^>]*value=""/);
    const visible = refSection.replace(/<[^>]*>|&(?:#\d+|\w+);/g, ' ');
    if (locale === 'en') expect(visible).not.toMatch(/[\u4e00-\u9fff]/);
    else expect(visible).not.toMatch(/[a-z]{2,}/i);

    if (game === 'poe1') {
      const upPatch = buildEnemyHitConfigPatchFromPreset({}, findBossSkillPreset('poe1', 'shaper_ball')!);
      state.build.config = { ...state.build.config, ...upPatch };
      const upSection = hitSection();
      expect(upSection).toContain('data-testid="config-boss-preset-source"');
      expect(upSection).toContain({ en: 'Verified', 'zh-CN': '上游校准', 'zh-TW': '上游校準' }[locale]);
      expect(upSection).not.toContain('data-testid="config-reference-preset-notice"');
    }
  });

  if (game === 'poe1') {
    it('displays active converted damage inputs at edited levels and produces identical exported custom hits across Calcs and Configuration on Min/Max', () => {
      // R6-P3-1: Configuration damage inputs reflect active converted components at Enemy Level = 72 before any edit
      const lv72Patch = buildEnemyHitConfigPatchFromPreset({}, findBossSkillPreset('poe1', 'uber_maven_memory_game')!);
      state.build.config = { ...state.build.config, ...lv72Patch, enemyLevel: 72 };
      const section72 = hitSection();
      expect(section72).toContain('110,214');
      expect(section72).toMatch(/config-enemy-hit-fire"[^>]*value="36738"/);
      expect(section72).toMatch(/config-enemy-hit-cold"[^>]*value="36738"/);
      expect(section72).toMatch(/config-enemy-hit-lightning"[^>]*value="36738"/);

      // R6-P2-1 & R6-P2-2: Compare Calcs vs Configuration Fire Pen = 15 edits across Min & Max for native & historical profiles
      const cases = [
        {
          label: 'native uber_sirus_meteor Min',
          level: 85,
          raw: { ...buildEnemyHitConfigPatchFromPreset({}, findBossSkillPreset('poe1', 'uber_sirus_meteor')!).rawInputs, enemyHitRollMode: 'Min' },
          expected: [9234, 36937, 0, 36937, 9234],
        },
        {
          label: 'native uber_maven_memory_game Min',
          level: 85,
          raw: { ...buildEnemyHitConfigPatchFromPreset({}, findBossSkillPreset('poe1', 'uber_maven_memory_game')!).rawInputs, enemyHitRollMode: 'Min' },
          expected: [0, 30237, 30237, 30237, 0],
        },
        {
          label: 'historical uber_sirus_meteor 11647x5 Max',
          level: 85,
          raw: {
            bossSkillPreset: 'uber_sirus_meteor', enemyIsBoss: 'Uber', __enemyIsUber: true, enemyDamageType: 'Spell',
            enemyHitRollMode: 'Max',
            enemyPhysicalDamage: 11647, enemyFireDamage: 11647, enemyColdDamage: 11647, enemyLightningDamage: 11647, enemyChaosDamage: 11647,
          },
          expected: [13394, 13394, 13394, 13394, 13394],
        },
        {
          label: 'historical sirus_meteor 6851x5 Max',
          level: 84,
          raw: {
            bossSkillPreset: 'sirus_meteor', enemyDamageType: 'Spell', enemyHitRollMode: 'Max',
            enemyPhysicalDamage: 6851, enemyFireDamage: 6851, enemyColdDamage: 6851, enemyLightningDamage: 6851, enemyChaosDamage: 6851,
          },
          expected: [7879, 7879, 7879, 7879, 7879],
        },
        {
          label: 'historical uber_maven_memory_game 34000x3 Max',
          level: 85,
          raw: {
            bossSkillPreset: 'uber_maven_memory_game', enemyIsBoss: 'Uber', __enemyIsUber: true, enemyDamageType: 'Spell',
            enemyHitRollMode: 'Max',
            enemyPhysicalDamage: 0, enemyFireDamage: 34000, enemyColdDamage: 34000, enemyLightningDamage: 34000, enemyChaosDamage: 0,
          },
          expected: [0, 39100, 39100, 39100, 0],
        },
      ] as const;

      for (const c of cases) {
        // 1. Edit Fire Pen = 15 in Configuration
        state.build = createEmptyBuild('poe1');
        state.build.level = 100;
        state.build.config = { ...state.build.config, enemyIsBoss: 'Pinnacle', enemyLevel: c.level, rawInputs: { ...c.raw, enemyCritChance: 0 } };
        function ConfigProbe() {
          const tree = ConfigTab();
          if (state.build.config.rawInputs?.bossSkillPreset) {
            expect(changeInput(tree, 'config-enemy-pen-fire', '15'), c.label + ' config input').toBe(true);
          }
          return tree;
        }
        renderToStaticMarkup(createElement(ConfigProbe));
        const fromConfig = structuredClone(state.build);

        // 2. Edit Fire Pen = 15 in Calcs HitSimulator
        state.build = createEmptyBuild('poe1');
        state.build.level = 100;
        state.build.config = { ...state.build.config, enemyIsBoss: 'Pinnacle', enemyLevel: c.level, rawInputs: { ...c.raw, enemyCritChance: 0 } };
        function CalcsProbe() {
          const tree = HitSimulator({ ...state, defence: state.calc.defence });
          // Expand drawer by passing custom raw on second pass or calling editCustomHitInputs directly if collapsed
          if (state.build.config.rawInputs?.bossSkillPreset) {
            const opened = changeInput(tree, 'calcs-custom-pen-fire', '15');
            if (!opened) {
              // Toggle drawer open and fire input on the expanded tree
              const toggleBtn = (n: ReactNode): boolean => Children.toArray(n).some(ch => {
                if (!isValidElement<{ children?: ReactNode; 'data-testid'?: string; onClick?: () => void }>(ch)) return false;
                if (ch.props['data-testid'] === 'calcs-custom-hit-toggle') {
                  ch.props.onClick!();
                  return true;
                }
                return toggleBtn(ch.props.children);
              });
              expect(toggleBtn(tree)).toBe(true);
            }
          }
          return tree;
        }
        renderToStaticMarkup(createElement(CalcsProbe));
        const fromCalcs = structuredClone(state.build);

        expect(fromConfig.config.rawInputs, c.label).toEqual(fromCalcs.config.rawInputs);
        expect(fromConfig.config.rawInputs).not.toHaveProperty('bossSkillPreset');
        expect(fromConfig.config.rawInputs).not.toHaveProperty('enemyHitRollMode');

        const xml = buildToPobXml(fromConfig);
        const dmgKeys = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'] as const;
        dmgKeys.forEach((k, idx) => {
          expect(xml, `${c.label} ${k}`).toContain(`<Input name="enemy${k}Damage" number="${c.expected[idx]}" />`);
        });
        const reimported = xmlToBuild(xml);
        const calcBefore = calculateBuild(fromConfig);
        const calcAfter = calculateBuild(reimported);
        expect(calcBefore.defence.mitigationBreakdown!.byType.map(r => r.incomingRaw), c.label).toEqual([...c.expected]);
        expect(calcAfter.defence.mitigationBreakdown!.byType.map(r => r.incomingRaw), c.label).toEqual([...c.expected]);
        expect(calcAfter.defence.effectiveHitPool, c.label).toBe(calcBefore.defence.effectiveHitPool);
      }
    });

    it('preserves Guardian Boss tier, 0% unset penetration, max hits, and EHP when editing Uber Atziri presets in either tab', () => {
      const atziriEditCases = [
        {
          label: 'Double Flameblast clear Fire Pen',
          presetId: 'uber_atziri_flameblast',
          configTestId: 'config-enemy-pen-fire',
          calcsTestId: 'calcs-custom-pen-fire',
          value: '',
          clearedPenKey: 'enemyFirePen',
          expectedIncoming: [0, 39088, 0, 0, 0],
          expectedEffectivePen: [0, 0, 0, 0, 0],
        },
        {
          label: 'Storm Call clear Lightning Pen',
          presetId: 'uber_atziri_storm_call',
          configTestId: 'config-enemy-pen-lightning',
          calcsTestId: 'calcs-custom-pen-lightning',
          value: '',
          clearedPenKey: 'enemyLightningPen',
          expectedIncoming: [0, 0, 0, 11800, 0],
          expectedEffectivePen: [0, 0, 0, 0, 0],
        },
        {
          label: 'Double Flameblast Cold Damage 40000',
          presetId: 'uber_atziri_flameblast',
          configTestId: 'config-enemy-hit-cold',
          calcsTestId: 'calcs-custom-hit-cold',
          value: '40000',
          clearedPenKey: undefined,
          expectedIncoming: [0, 39088, 40000, 0, 0],
          expectedEffectivePen: [0, 10, 0, 0, 0],
        },
        {
          label: 'Storm Call Cold Damage 40000',
          presetId: 'uber_atziri_storm_call',
          configTestId: 'config-enemy-hit-cold',
          calcsTestId: 'calcs-custom-hit-cold',
          value: '40000',
          clearedPenKey: undefined,
          expectedIncoming: [0, 0, 40000, 11800, 0],
          expectedEffectivePen: [0, 0, 0, 0, 0],
        },
        {
          label: 'Double Flameblast Fire Pen 15 keeps Cold/Lightning max hits unpenalized',
          presetId: 'uber_atziri_flameblast',
          configTestId: 'config-enemy-pen-fire',
          calcsTestId: 'calcs-custom-pen-fire',
          value: '15',
          clearedPenKey: undefined,
          expectedIncoming: [0, 39088, 0, 0, 0],
          expectedEffectivePen: [0, 15, 0, 0, 0],
        },
      ] as const;

      const seedUberAtziriBuild = (presetId: string) => {
        const b = createEmptyBuild('poe1');
        b.level = 100;
        b.config = {
          ...b.config,
          enemyLevel: 85,
          enemyIsBoss: 'Pinnacle',
          rawInputs: { presetBossSkills: 'None', enemyIsBoss: 'Uber', __enemyIsUber: true, enemyCritChance: 0 },
        };
        const patch = buildEnemyHitConfigPatchFromPreset(
          b.config.rawInputs,
          findBossSkillPreset('poe1', presetId)!,
          { enemyLevel: b.config.enemyLevel, enemyIsBoss: b.config.enemyIsBoss },
        );
        b.config = { ...b.config, ...patch };
        return b;
      };

      for (const c of atziriEditCases) {
        // 1. Edit in Configuration tab
        state.build = seedUberAtziriBuild(c.presetId);
        function ConfigAtziriProbe() {
          const tree = ConfigTab();
          if (state.build.config.rawInputs?.bossSkillPreset) {
            expect(changeInput(tree, c.configTestId, c.value), c.label + ' config input').toBe(true);
          }
          return tree;
        }
        renderToStaticMarkup(createElement(ConfigAtziriProbe));
        const fromConfig = structuredClone(state.build);

        // 2. Edit in Calcs HitSimulator tab
        state.build = seedUberAtziriBuild(c.presetId);
        function CalcsAtziriProbe() {
          const tree = HitSimulator({ ...state, defence: state.calc.defence });
          if (state.build.config.rawInputs?.bossSkillPreset) {
            const opened = changeInput(tree, c.calcsTestId, c.value);
            if (!opened) {
              const toggleBtn = (n: ReactNode): boolean => Children.toArray(n).some(ch => {
                if (!isValidElement<{ children?: ReactNode; 'data-testid'?: string; onClick?: () => void }>(ch)) return false;
                if (ch.props['data-testid'] === 'calcs-custom-hit-toggle') {
                  ch.props.onClick!();
                  return true;
                }
                return toggleBtn(ch.props.children);
              });
              expect(toggleBtn(tree), c.label + ' expand custom drawer').toBe(true);
            }
          }
          return tree;
        }
        renderToStaticMarkup(createElement(CalcsAtziriProbe));
        const fromCalcs = structuredClone(state.build);

        expect(fromConfig.config.enemyIsBoss, c.label).toBe('Guardian');
        expect(fromCalcs.config.enemyIsBoss, c.label).toBe('Guardian');
        expect(fromConfig.config.rawInputs, c.label).toEqual(fromCalcs.config.rawInputs);
        expect(fromConfig.config.rawInputs, c.label).not.toHaveProperty('bossSkillPreset');
        expect(fromConfig.config.rawInputs, c.label).not.toHaveProperty('enemyIsBoss');
        expect(fromConfig.config.rawInputs, c.label).not.toHaveProperty('__enemyIsUber');
        if (c.clearedPenKey) {
          expect(fromConfig.config.rawInputs, c.label).not.toHaveProperty(c.clearedPenKey);
        }

        const xmlConfig = buildToPobXml(fromConfig);
        const xmlCalcs = buildToPobXml(fromCalcs);
        expect(xmlConfig, c.label).toBe(xmlCalcs);
        expect(xmlConfig, c.label).toContain('<Input name="enemyIsBoss" string="Boss" />');
        expect(xmlConfig, c.label).not.toContain('string="Uber"');
        expect(xmlConfig, c.label).not.toContain('presetBossSkills');
        expect(xmlConfig, c.label).not.toContain('bossSkillPreset');

        const reimported = xmlToBuild(xmlConfig);
        expect(reimported.config.enemyIsBoss, c.label).toBe('Guardian');
        expect(reimported.config.rawInputs?.__enemyIsUber, c.label).toBeUndefined();

        const calcBefore = calculateBuild(fromConfig);
        const calcAfter = calculateBuild(reimported);
        expect(calcBefore.defence.mitigationBreakdown!.byType.map(r => r.incomingRaw), c.label).toEqual([...c.expectedIncoming]);
        expect(calcAfter.defence.mitigationBreakdown!.byType.map(r => r.incomingRaw), c.label).toEqual([...c.expectedIncoming]);
        expect(calcBefore.defence.mitigationBreakdown!.byType.map(r => r.enemyPenPct), c.label).toEqual([...c.expectedEffectivePen]);
        expect(calcAfter.defence.mitigationBreakdown!.byType.map(r => r.enemyPenPct), c.label).toEqual([...c.expectedEffectivePen]);
        expect(calcAfter.defence.maxFireHitTaken, c.label).toBe(calcBefore.defence.maxFireHitTaken);
        expect(calcAfter.defence.maxColdHitTaken, c.label).toBe(calcBefore.defence.maxColdHitTaken);
        expect(calcAfter.defence.maxLightningHitTaken, c.label).toBe(calcBefore.defence.maxLightningHitTaken);
        expect(calcAfter.defence.effectiveHitPool, c.label).toBe(calcBefore.defence.effectiveHitPool);

        // Stored pre-preset Uber Pinnacle snapshot remains intact for Reset
        const resetPatch = buildEnemyHitConfigPatchFromPreset(fromConfig.config.rawInputs, null);
        expect(resetPatch, c.label + ' reset').toEqual({
          enemyLevel: 85,
          enemyIsBoss: 'Pinnacle',
          rawInputs: { enemyCritChance: 0, enemyIsBoss: 'Uber', __enemyIsUber: true },
        });
      }
    });

    it('reconciles all 7 legacy v0.9.88 saved presets before display, first export, and first edit across both tabs against XML-import controls', () => {
      const legacySavedCases = [
        {
          id: 'atziri_flameblast',
          tier: 'Guardian' as const,
          level: 80,
          raw: { bossSkillPreset: 'atziri_flameblast', enemyDamageType: 'Spell', enemyFireDamage: 13572, enemyFirePen: 10 },
          expectedPenValues: { fire: '8', cold: '', lightning: '' },
        },
        {
          id: 'uber_atziri_flameblast',
          tier: 'Guardian' as const,
          level: 83,
          raw: {
            bossSkillPreset: 'uber_atziri_flameblast',
            enemyIsBoss: 'Uber',
            __enemyIsUber: true,
            enemyDamageType: 'Spell',
            enemyFireDamage: 24430,
            enemyFirePen: 20,
          },
          expectedPenValues: { fire: '10', cold: '', lightning: '' },
        },
        {
          id: 'uber_exarch_ball',
          tier: 'Pinnacle' as const,
          level: 85,
          raw: {
            bossSkillPreset: 'uber_exarch_ball',
            enemyIsBoss: 'Uber',
            __enemyIsUber: true,
            enemyDamageType: 'Spell',
            enemyFireDamage: 17280,
            enemyFirePen: 10,
          },
          expectedPenValues: { fire: '', cold: '', lightning: '' },
        },
        {
          id: 'eater_beam',
          tier: 'Pinnacle' as const,
          level: 84,
          raw: { bossSkillPreset: 'eater_beam', enemyDamageType: 'Spell', enemyLightningDamage: 14200, enemyLightningPen: 20 },
          expectedPenValues: { fire: '', cold: '', lightning: '' },
        },
        {
          id: 'uber_eater_beam',
          tier: 'Pinnacle' as const,
          level: 85,
          raw: {
            bossSkillPreset: 'uber_eater_beam',
            enemyIsBoss: 'Uber',
            __enemyIsUber: true,
            enemyDamageType: 'Spell',
            enemyLightningDamage: 22720,
            enemyLightningPen: 30,
          },
          expectedPenValues: { fire: '', cold: '', lightning: '' },
        },
        {
          id: 'maven_fireball',
          tier: 'Pinnacle' as const,
          level: 84,
          raw: { bossSkillPreset: 'maven_fireball', enemyDamageType: 'SpellProjectile', enemyFireDamage: 11400, enemyFirePen: 15 },
          expectedPenValues: { fire: '', cold: '', lightning: '' },
        },
        {
          id: 'uber_maven_memory_game',
          tier: 'Pinnacle' as const,
          level: 85,
          raw: {
            bossSkillPreset: 'uber_maven_memory_game',
            enemyIsBoss: 'Uber',
            __enemyIsUber: true,
            enemyDamageType: 'Spell',
            enemyFireDamage: 34000,
            enemyColdDamage: 34000,
            enemyLightningDamage: 34000,
            enemyFirePen: 15,
            enemyColdPen: 15,
            enemyLightningPen: 15,
          },
          expectedPenValues: { fire: '', cold: '', lightning: '' },
        },
      ] as const;

      const makeSavedDraft = (c: (typeof legacySavedCases)[number]): Build => {
        const b = createEmptyBuild('poe1');
        b.level = 100;
        b.config = {
          ...b.config,
          enemyIsBoss: c.tier,
          enemyLevel: c.level,
          rawInputs: {
            enemyPhysicalDamage: 0,
            enemyFireDamage: 0,
            enemyColdDamage: 0,
            enemyLightningDamage: 0,
            enemyChaosDamage: 0,
            _prePresetEnemyLevel: 85,
            _prePresetEnemyIsBoss: 'Pinnacle',
            _prePresetRawEnemyIsBoss: 'Uber',
            enemyCritChance: 0,
            ...c.raw,
          },
        };
        return b;
      };

      const readInputVal = (html: string, testId: string): string => {
        const tag = html.match(new RegExp(`<input[^>]*data-testid="${testId}"[^>]*>`))?.[0] ?? '';
        return tag.match(/\bvalue="([^"]*)"/)?.[1] ?? '';
      };

      const editCold40kInConfig = (initialBuild: Build): Build => {
        state.build = structuredClone(initialBuild);
        function ConfigColdProbe() {
          const tree = ConfigTab();
          if (state.build.config.rawInputs?.bossSkillPreset) {
            expect(changeInput(tree, 'config-enemy-hit-cold', '40000')).toBe(true);
          }
          return tree;
        }
        renderToStaticMarkup(createElement(ConfigColdProbe));
        return structuredClone(state.build);
      };

      const editCold40kInCalcs = (initialBuild: Build): Build => {
        state.build = structuredClone(initialBuild);
        function CalcsColdProbe() {
          const tree = HitSimulator({ ...state, defence: state.calc.defence });
          if (state.build.config.rawInputs?.bossSkillPreset) {
            const opened = changeInput(tree, 'calcs-custom-hit-cold', '40000');
            if (!opened) {
              const toggleBtn = (n: ReactNode): boolean => Children.toArray(n).some(ch => {
                if (!isValidElement<{ children?: ReactNode; 'data-testid'?: string; onClick?: () => void }>(ch)) return false;
                if (ch.props['data-testid'] === 'calcs-custom-hit-toggle') {
                  ch.props.onClick!();
                  return true;
                }
                return toggleBtn(ch.props.children);
              });
              expect(toggleBtn(tree)).toBe(true);
            }
          }
          return tree;
        }
        renderToStaticMarkup(createElement(CalcsColdProbe));
        return structuredClone(state.build);
      };

      for (const c of legacySavedCases) {
        const savedDraft = makeSavedDraft(c);

        // 1. Display check on unhydrated persisted Build in both ConfigTab and Calcs HitSimulator
        state.build = structuredClone(savedDraft);
        const configHtml = renderToStaticMarkup(createElement(ConfigTab));
        for (const ele of ['fire', 'cold', 'lightning'] as const) {
          expect(readInputVal(configHtml, `config-enemy-pen-${ele}`), `${c.id} config ${ele} pen`).toBe(c.expectedPenValues[ele]);
        }

        const hasTestId = (n: ReactNode, testId: string): boolean =>
          Children.toArray(n).some(ch => {
            if (!isValidElement<{ children?: ReactNode; 'data-testid'?: string }>(ch)) return false;
            if (typeof ch.type === 'function') {
              return hasTestId((ch.type as (p: unknown) => ReactNode)(ch.props), testId);
            }
            return ch.props['data-testid'] === testId || hasTestId(ch.props.children, testId);
          });

        function ExpandedCalcsDisplayProbe() {
          const tree = HitSimulator({ ...state, defence: state.calc.defence });
          if (!hasTestId(tree, 'calcs-custom-pen-fire')) {
            const toggleBtn = (n: ReactNode): boolean => Children.toArray(n).some(ch => {
              if (!isValidElement<{ children?: ReactNode; 'data-testid'?: string; onClick?: () => void }>(ch)) return false;
              if (ch.props['data-testid'] === 'calcs-custom-hit-toggle') {
                ch.props.onClick!();
                return true;
              }
              return toggleBtn(ch.props.children);
            });
            expect(toggleBtn(tree)).toBe(true);
          }
          return tree;
        }
        const calcsHtml = renderToStaticMarkup(createElement(ExpandedCalcsDisplayProbe));
        expect(calcsHtml, `${c.id} calcs drawer expanded`).toContain('calcs-custom-pen-fire');
        for (const ele of ['fire', 'cold', 'lightning'] as const) {
          expect(readInputVal(calcsHtml, `calcs-custom-pen-${ele}`), `${c.id} calcs ${ele} pen`).toBe(c.expectedPenValues[ele]);
        }

        // 2. First export vs XML-import control
        const firstExportXml = buildToPobXml(savedDraft);
        const xmlImportControl = xmlToBuild(firstExportXml);
        expect(firstExportXml, `${c.id} first export`).toBe(buildToPobXml(xmlImportControl));

        // 3. First unrelated edit (Cold Damage = 40,000) from unhydrated draft vs XML-import control across both tabs
        const draftEditedConfig = editCold40kInConfig(savedDraft);
        const draftEditedCalcs = editCold40kInCalcs(savedDraft);
        const controlEditedConfig = editCold40kInConfig(xmlImportControl);
        const controlEditedCalcs = editCold40kInCalcs(xmlImportControl);

        expect(draftEditedConfig.config.rawInputs, `${c.id} rawInputs parity`).toEqual(draftEditedCalcs.config.rawInputs);
        expect(buildToPobXml(draftEditedConfig), `${c.id} config vs calcs xml`).toBe(buildToPobXml(draftEditedCalcs));
        expect(buildToPobXml(draftEditedConfig), `${c.id} draft vs control config xml`).toBe(buildToPobXml(controlEditedConfig));
        expect(buildToPobXml(draftEditedCalcs), `${c.id} draft vs control calcs xml`).toBe(buildToPobXml(controlEditedCalcs));

        const draftCalc = calculateBuild(draftEditedConfig);
        const controlCalc = calculateBuild(controlEditedConfig);
        expect(draftCalc.defence.effectiveHitPool, `${c.id} EHP`).toBe(controlCalc.defence.effectiveHitPool);
        expect(draftCalc.defence.maxFireHitTaken, `${c.id} maxFire`).toBe(controlCalc.defence.maxFireHitTaken);
        expect(draftCalc.defence.maxColdHitTaken, `${c.id} maxCold`).toBe(controlCalc.defence.maxColdHitTaken);
        expect(draftCalc.defence.maxLightningHitTaken, `${c.id} maxLight`).toBe(controlCalc.defence.maxLightningHitTaken);

        // Pre-preset reset snapshot remains intact after editing the saved draft
        expect(buildEnemyHitConfigPatchFromPreset(draftEditedConfig.config.rawInputs, null), `${c.id} reset`).toEqual({
          enemyLevel: 85,
          enemyIsBoss: 'Pinnacle',
          rawInputs: { enemyCritChance: 0, enemyIsBoss: 'Uber', __enemyIsUber: true },
        });
      }
    });
  }

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('prefers the calculated weakest hit in %s', locale => {
    state.locale = locale;
    Object.assign(state.calc.defence, {
      maxPhysHitTaken: 100, maxFireHitTaken: 200, maxColdHitTaken: 300,
      maxLightningHitTaken: 400, maxChaosHitTaken: 500,
      mitigationBreakdown: { weakestMaxHitType: 'Lightning' },
    });
    const { block, rows } = maxHits();
    expect(block).toContain(copy[locale].title);
    expect(block.match(/sidebar-weakest-max-hit/g)).toHaveLength(1);
    copy[locale].rows.forEach((label, index) => {
      expect(rows[index]).toContain(label);
      expect(rows[index]).toContain(String(100 * (index + 1)));
    });
    expect(rows[3]).toContain('sidebar-weakest-max-hit');
    expect(rows[3]).toContain(copy[locale].weakest);
  });

  it('falls back to the first positive minimum and skips missing chaos damage', () => {
    Object.assign(state.calc.defence, {
      maxPhysHitTaken: 500, maxEleHitTaken: 250, maxFireHitTaken: undefined,
      maxColdHitTaken: undefined, maxLightningHitTaken: undefined, maxChaosHitTaken: undefined,
      mitigationBreakdown: undefined,
    });
    const { rows } = maxHits();
    expect(rows[1]).toContain('sidebar-weakest-max-hit');
    for (const row of rows.slice(1, 4)) expect(row).toContain('>250<');
    expect(rows[4]).toContain('>0<');
    Object.assign(state.calc.defence, { maxPhysHitTaken: 0, maxEleHitTaken: 0 });
    expect(maxHits().block).not.toContain('sidebar-weakest-max-hit');
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('localizes presets and opens only configured hits in %s', locale => {
    state.locale = locale;
    state.build.config.rawInputs = { unrelated: true };
    const section = hitSection();
    expect(section).not.toMatch(/^<details[^>]*\bopen\b/);
    expect(section).toContain(copy[locale].config);
    expect(section).not.toContain('config-enemy-hit-reset');
    expect(section).toContain('config-boss-skill-preset');
    expect(section).toContain('config-enemy-damage-type');
    for (const type of ['physical', 'fire', 'cold', 'lightning', 'chaos']) {
      expect(section).toContain('config-enemy-hit-' + type);
      expect(section).toContain('config-enemy-pen-' + (type === 'physical' ? 'overwhelm' : type));
    }
    const presets = getBossSkillPresetsForGame(game);
    expect(presets.map(skill => skill.id)).toEqual(expect.arrayContaining(game === 'poe1'
      ? ['shaper_slam', 'sirus_meteor', 'maven_memory_game']
      : ['poe2_pinnacle_slam', 'poe2_pinnacle_chaos_blast']));
    for (const skill of presets) expect(section).toContain(localizeText(skill.name, locale) + ' · ');
    expect(section).not.toContain(game === 'poe1' ? 'poe2_pinnacle_slam' : 'shaper_slam');
    if (locale !== 'en') {
      expect(section.replace(/<[^>]+>/g, '')).not.toMatch(/[a-z]{2,}|\[\w+\|/i);
    }

    const preset = presets[0]!;
    state.build.config.rawInputs = buildEnemyHitConfigPatchFromPreset(undefined, preset).rawInputs;
    const selected = hitSection();
    expect(selected).toMatch(/^<details[^>]*\bopen\b/);
    expect(selected).toContain(copy[locale].active);
    expect(selected).toContain('value="' + preset.id + '" selected');
    expect(selected).toContain('config-enemy-hit-reset');
    state.build.config.rawInputs = { enemyFireDamage: 123 };
    const custom = hitSection();
    expect(custom).toMatch(/^<details[^>]*\bopen\b/);
    expect(custom).toContain(copy[locale].custom);
    expect(custom).toMatch(/config-enemy-hit-fire"[^>]*value="123"/);
  });
});

it('replaces a custom hit with Shaper Ball and resets only the enemy hit inputs', () => {
  const previous = { unrelated: true, ...Object.fromEntries(ENEMY_HIT_RAW_INPUT_KEYS.map(key => [key, 1])) };
  const patch = buildEnemyHitConfigPatchFromPreset(previous, findBossSkillPreset('poe1', 'shaper_ball')!);
  expect(patch).toEqual({
    enemyLevel: 84, enemyIsBoss: 'Pinnacle',
    rawInputs: {
      unrelated: true, bossSkillPreset: 'shaper_ball', enemyDamageType: 'SpellProjectile',
      enemyPhysicalDamage: 0, enemyColdDamage: 8686, enemyFireDamage: 0,
      enemyLightningDamage: 0, enemyChaosDamage: 0, enemyColdPen: 25,
    },
  });
  expect(buildEnemyHitConfigPatchFromPreset(patch.rawInputs, null)).toEqual({ rawInputs: { unrelated: true } });
  expect(previous).toHaveProperty('enemyColdPen', 1);

  // Chained presets preserve and restore the original pre-preset level and boss tier on Reset.
  const first = buildEnemyHitConfigPatchFromPreset(
    { enemyIsBoss: 'Pinnacle', unrelated: true },
    findBossSkillPreset('poe1', 'maven_memory_game')!,
    { enemyLevel: 84, enemyIsBoss: 'Pinnacle' },
  );
  const second = buildEnemyHitConfigPatchFromPreset(
    first.rawInputs,
    findBossSkillPreset('poe1', 'atziri_flameblast')!,
    { enemyLevel: first.enemyLevel, enemyIsBoss: first.enemyIsBoss },
  );
  expect(second.enemyLevel).toBe(80);
  expect(second.enemyIsBoss).toBe('Guardian');
  expect(second.rawInputs?.enemyIsBoss).toBeUndefined();
  const reset = buildEnemyHitConfigPatchFromPreset(second.rawInputs, null);
  expect(reset).toEqual({
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    rawInputs: { unrelated: true, enemyIsBoss: 'Pinnacle' },
  });

  // Chained Uber -> non-Uber -> Reset when original rawInputs.enemyIsBoss was absent must NOT retain Uber.
  const uberFirst = buildEnemyHitConfigPatchFromPreset(
    { unrelated: true },
    findBossSkillPreset('poe1', 'uber_shaper_slam')!,
    { enemyLevel: 84, enemyIsBoss: 'Pinnacle' },
  );
  const shaperSecond = buildEnemyHitConfigPatchFromPreset(
    uberFirst.rawInputs,
    findBossSkillPreset('poe1', 'shaper_slam')!,
    { enemyLevel: uberFirst.enemyLevel, enemyIsBoss: uberFirst.enemyIsBoss },
  );
  const resetAfterUber = buildEnemyHitConfigPatchFromPreset(shaperSecond.rawInputs, null);
  expect(resetAfterUber).toEqual({
    enemyLevel: 84,
    enemyIsBoss: 'Pinnacle',
    rawInputs: { unrelated: true },
  });
});

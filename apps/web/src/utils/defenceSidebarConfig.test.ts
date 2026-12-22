import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildEnemyHitConfigPatchFromPreset,
  ENEMY_HIT_RAW_INPUT_KEYS,
  findBossSkillPreset,
  getBossSkillPresetsForGame,
  type Build,
  type CalcOutput,
  type Locale,
} from '@webpob/core';
import { calculateBuild } from '@webpob/calc';
import { createEmptyBuild } from '@webpob/data';
import { localizeText } from '@webpob/i18n';
import { ConfigTab } from '../components/ConfigTab';
import { SidebarStats } from '../components/SidebarStats';

const state = vi.hoisted(() => ({
  locale: 'en' as Locale,
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  calcReady: true,
  dataLoading: false,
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
  });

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

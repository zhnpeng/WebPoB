import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CalcDefenceOutput, DefenceDamageTypeBreakdown, DefenceHitSimulationSummary, Locale } from '@webpob/core';
import { calculateBuild } from '@webpob/calc';
import { buildEnemyHitConfigPatchFromPreset, findBossSkillPreset, resolvePresetDamageForRollMode, SURVIVE_LAB_RAW_INPUT_KEYS } from '@webpob/core';
import { classifyBreakdownSourceCategory, localizeBreakdownSource, resolveBreakdownSourceTarget } from './breakdownSourceLabel';
import { createEmptyBuild, getTreeForGame } from '@webpob/data';
import { localizeText } from '@webpob/i18n';
import { DefenceMitigationPanel, editCustomHitInputs, MitigationDetails } from '../components/DefenceMitigationPanel';
import { createEmptyCalcOutput } from './emptyCalcOutput';

const types = ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos'] as const;
const locales = ['zh-CN', 'zh-TW', 'en'] as const;

function simulation(): DefenceHitSimulationSummary {
  const byType = types.map((damageType): DefenceDamageTypeBreakdown => ({
    damageType,
    incomingRaw: 0, afterShift: 0, shiftedOut: [],
    rawResistPct: 90, effectiveResistPct: 90, enemyPenPct: 0,
    appliedArmour: 0, armourDrPct: 0, additionalDrPct: 0, additionalDrSources: [],
    enemyOverwhelmPct: 0, totalDrPct: 0,
    additiveTakenIncPct: 0, additiveTakenSources: [], multiplicativeFactors: [],
    totalTakenMult: 0.1, finalTaken: 0, maxHitTaken: 64920, dotTakenMult: 0.1, dotEhp: 64920,
  }));
  const [physical, fire, , lightning, chaos] = byType;
  Object.assign(physical!, {
    incomingRaw: 10000, afterShift: 1000,
    shiftedOut: [
      { to: 'Fire', pct: 40, sources: [{ source: 'Custom Modifiers', type: 'BASE', value: 40 }] },
      { to: 'Lightning', pct: 50, sources: [{ source: 'Custom Modifiers', type: 'BASE', value: 50 }] },
    ],
    rawResistPct: 0, effectiveResistPct: 0,
    appliedArmour: 5000, armourDrPct: 50, additionalDrPct: 12,
    additionalDrSources: [{ source: 'Endurance Charges (3)', type: 'BASE', value: 12 }],
    enemyOverwhelmPct: 2, totalDrPct: 60,
    additiveTakenIncPct: -10,
    additiveTakenSources: [{ source: 'Custom Modifiers', type: 'INC', value: -10 }],
    multiplicativeFactors: [
      { id: 'fortify', labelEn: 'Fortify', labelZh: '护体', labelZhTw: '護體', multiplier: 0.8, pctDelta: -20, source: 'Fortify' },
      { id: 'taunt', labelEn: 'Taunt', labelZh: '嘲讽', labelZhTw: '嘲諷', multiplier: 0.9, pctDelta: -10, source: 'Taunted Enemy' },
    ],
    totalTakenMult: 0.2592, finalTaken: 259.2, dotTakenMult: 0.9, dotEhp: 7213,
  } satisfies Partial<DefenceDamageTypeBreakdown>);
  Object.assign(fire!, { afterShift: 4000, enemyPenPct: 5, effectiveResistPct: 85, totalTakenMult: 0.15, finalTaken: 600 });
  Object.assign(lightning!, { afterShift: 5000, finalTaken: 500 });
  Object.assign(chaos!, { maxHitTaken: 6492, rawResistPct: 0, effectiveResistPct: 0, totalTakenMult: 1 });
  return {
    category: 'Melee', isCustomHit: true, presetId: '', totalIncomingRaw: 10000,
    totalMitigatedDamage: 1359.2, overallMitigationPct: 86.408, survivesSingleHit: true,
    pools: {
      wardBefore: 0, wardRemaining: 0, guardBefore: 0, guardRemaining: 0,
      esBefore: 1356, esRemaining: 0, manaBefore: 500, manaRemaining: 500,
      lifeBefore: 6492, lifeRemaining: 6489, lifeRemainingPct: 99.95,
    },
    weakestMaxHitType: 'Chaos', byType,
  };
}

function checkLocale(html: string, locale: Locale) {
  const visible = html.replace(/<[^>]*>|&(?:#\d+|\w+);/g, ' ');
  if (locale === 'en') expect(visible).not.toMatch(/[\u4e00-\u9fff]/);
  else expect(visible).not.toMatch(/[a-z]/i);
}

describe('custom hit edits', () => {
  it.each([['Max', 9555], ['Min', 7817]] as const)('keeps Shaper Ball %s damage after editing penetration', (mode, expected) => {
    const build = createEmptyBuild('poe1');
    const preset = findBossSkillPreset('poe1', 'shaper_ball')!;
    const patch = buildEnemyHitConfigPatchFromPreset({}, preset, build.config);
    const raw = { ...patch.rawInputs, enemyHitRollMode: mode, enemyHitCritMode: 'Never' };
    expect(raw).toMatchObject({ bossSkillPreset: 'shaper_ball', enemyColdPen: 25 });
    const rawInputs = editCustomHitInputs(raw, 'enemyColdPen', '26');
    expect(rawInputs).toMatchObject({ enemyColdPen: 26, enemyColdDamage: expected, enemyHitCritMode: 'Never' });
    expect(rawInputs).not.toHaveProperty('bossSkillPreset');
    expect(rawInputs).not.toHaveProperty('enemyHitRollMode');
    build.config = { ...build.config, ...patch, rawInputs };
    expect(calculateBuild(build).defence.mitigationBreakdown?.totalIncomingRaw).toBe(expected);
  });

  it('materializes historical and converted native preset components accurately on Min/Max penetration edits', () => {
    // Historical 5-component Uber Sirus Meteor (11,647×5) at Max -> 13,394×5; at Min -> 9,900×5
    for (const [mode, expected] of [['Max', 13394], ['Min', 9900]] as const) {
      const histSirus = {
        bossSkillPreset: 'uber_sirus_meteor',
        enemyIsBoss: 'Uber',
        __enemyIsUber: true,
        enemyDamageType: 'Spell',
        enemyHitRollMode: mode,
        enemyPhysicalDamage: 11647,
        enemyFireDamage: 11647,
        enemyColdDamage: 11647,
        enemyLightningDamage: 11647,
        enemyChaosDamage: 11647,
      };
      const edited = editCustomHitInputs(histSirus, 'enemyFirePen', '15', undefined, 85);
      expect(edited).toMatchObject({
        enemyPhysicalDamage: expected,
        enemyFireDamage: expected,
        enemyColdDamage: expected,
        enemyLightningDamage: expected,
        enemyChaosDamage: expected,
        enemyFirePen: 15,
      });
      expect(edited).not.toHaveProperty('bossSkillPreset');
      expect(edited).not.toHaveProperty('enemyHitRollMode');
    }

    // Historical 34,000×3 Uber Maven Memory Game at Max -> 39,100×3; at Min -> 28,900×3
    for (const [mode, expected] of [['Max', 39100], ['Min', 28900]] as const) {
      const histMaven = {
        bossSkillPreset: 'uber_maven_memory_game',
        enemyIsBoss: 'Uber',
        __enemyIsUber: true,
        enemyDamageType: 'Spell',
        enemyHitRollMode: mode,
        enemyPhysicalDamage: 0,
        enemyFireDamage: 34000,
        enemyColdDamage: 34000,
        enemyLightningDamage: 34000,
        enemyChaosDamage: 0,
      };
      const edited = editCustomHitInputs(histMaven, 'enemyFirePen', '15', undefined, 85);
      expect(edited).toMatchObject({
        enemyPhysicalDamage: 0,
        enemyFireDamage: expected,
        enemyColdDamage: expected,
        enemyLightningDamage: expected,
        enemyChaosDamage: 0,
        enemyFirePen: 15,
      });
      expect(edited).not.toHaveProperty('bossSkillPreset');
      expect(edited).not.toHaveProperty('enemyHitRollMode');
    }
  });

  it('keeps a deliberate roll mode on an already custom hit', () => {
    expect(editCustomHitInputs({ enemyHitRollMode: 'Max' }, 'enemyColdDamage', '1000'))
      .toEqual({ enemyHitRollMode: 'Max', enemyColdDamage: 1000 });
  });

  it('preserves imported Desktop skill and roll range on individual numeric edits while clearing on category replacement', () => {
    const raw = { presetBossSkills: 'Maven Memory Game', enemyDamageRollRange: 70, enemyIsBoss: 'Uber', __enemyIsUber: true };
    const editedPen = editCustomHitInputs(raw, 'enemyFirePen', '15');
    expect(editedPen).toEqual({ ...raw, enemyFirePen: 15 });

    const build = createEmptyBuild('poe1');
    build.level = 100;
    build.config = {
      ...build.config,
      enemyLevel: 85,
      enemyIsBoss: 'Pinnacle',
      rawInputs: editedPen,
    };
    const summary = calculateBuild(build).defence.mitigationBreakdown!;
    expect(summary.category).toBe('Spell');
    expect(summary.avoidanceSummary).toMatchObject({
      cannotBeBlocked: true, cannotBeDodged: true, cannotBeSuppressed: true, blockPct: 0,
    });
    expect(summary.byType.map(r => r.enemyPenPct)).toEqual([0, 15, 0, 0, 0]);
    expect(summary.byType.slice(1, 4).every(r => r.incomingRaw >= 40820)).toBe(true);

    // Explicit category change replaces the Desktop simulation cleanly.
    expect(editCustomHitInputs(editedPen, 'enemyDamageType', 'Melee')).toEqual({
      enemyIsBoss: 'Uber', __enemyIsUber: true, enemyFirePen: 15, enemyDamageType: 'Melee',
    });
  });

  it.each(locales)('displays evaluated Desktop boss damage, locked category and DoT preset state in %s', locale => {
    const shaperBuild = createEmptyBuild('poe1');
    shaperBuild.level = 100;
    shaperBuild.config = {
      ...shaperBuild.config,
      enemyLevel: 85,
      enemyIsBoss: 'Pinnacle',
      rawInputs: { presetBossSkills: 'Shaper Ball', enemyIsBoss: 'Uber', __enemyIsUber: true },
    };
    const shaperCalc = calculateBuild(shaperBuild);
    const shaperHtml = renderToStaticMarkup(createElement(DefenceMitigationPanel, {
      build: shaperBuild, locale, defence: shaperCalc.defence, updateConfig: () => {},
    }));
    checkLocale(shaperHtml, locale);
    expect(shaperHtml).toContain('value="desktop:Shaper Ball" selected');
    expect(shaperHtml).toContain('13,584');
    expect(shaperHtml).not.toContain('value="uber_shaper_ball" selected');
    expect(shaperHtml).toContain('value="SpellProjectile" selected');

    for (const dotSkill of ['Shaper Beam', 'Cortex Ground Degen'] as const) {
      const dotBuild = createEmptyBuild('poe1');
      dotBuild.level = 100;
      dotBuild.config = {
        ...dotBuild.config,
        enemyLevel: 85,
        enemyIsBoss: 'Pinnacle',
        rawInputs: { presetBossSkills: dotSkill, enemyIsBoss: 'Uber', __enemyIsUber: true },
      };
      const dotCalc = calculateBuild(dotBuild);
      const dotHtml = renderToStaticMarkup(createElement(DefenceMitigationPanel, {
        build: dotBuild, locale, defence: dotCalc.defence, updateConfig: () => {},
      }));
      checkLocale(dotHtml, locale);
      expect(dotHtml).toContain(`value="desktop:${dotSkill}" selected`);
      expect(dotHtml).toContain('value="DamageOverTime" selected');
      expect(dotHtml).toContain('data-testid="calcs-dot-preset-notice"');
      expect(dotHtml).not.toContain('data-testid="calcs-ehp-telemetry"');
      expect(dotHtml).not.toContain('9,999');
    }

    // Legacy 34,000×3 native share displays 34,000 on the selected option, and Uber Atziri displays 39,088 (24,430 × 1.6)
    const legacyBuild = createEmptyBuild('poe1');
    legacyBuild.level = 100;
    legacyBuild.config = {
      ...legacyBuild.config,
      enemyLevel: 85,
      enemyIsBoss: 'Pinnacle',
      rawInputs: {
        bossSkillPreset: 'uber_maven_memory_game',
        enemyIsBoss: 'Uber',
        __enemyIsUber: true,
        enemyDamageType: 'Spell',
        enemyPhysicalDamage: 0,
        enemyFireDamage: 34000,
        enemyColdDamage: 34000,
        enemyLightningDamage: 34000,
        enemyChaosDamage: 0,
      },
    };
    const legacyCalc = calculateBuild(legacyBuild);
    const legacyHtml = renderToStaticMarkup(createElement(DefenceMitigationPanel, {
      build: legacyBuild, locale, defence: legacyCalc.defence, updateConfig: () => {},
    }));
    checkLocale(legacyHtml, locale);
    expect(legacyHtml).toContain('34,000');
    expect(legacyHtml).toContain('39,088');
  });
});

describe.each(['poe1', 'poe2'] as const)('Calcs hit simulator · %s', game => {
  function render(locale: Locale, mitigationBreakdown?: DefenceHitSimulationSummary, rawInputs = {}, pools: Partial<CalcDefenceOutput> = {}) {
    const build = createEmptyBuild(game);
    build.config.rawInputs = rawInputs;
    const defence = { ...createEmptyCalcOutput(build).defence, maxPhysHitTaken: 3200, maxEleHitTaken: 5100, ...pools, mitigationBreakdown };
    const html = renderToStaticMarkup(createElement(DefenceMitigationPanel, { build, locale, defence, updateConfig: () => {} }));
    checkLocale(html, locale);
    expect(html).not.toMatch(/#(?:0b0e14|111622|0d111a|0c0e15|080b12|252b3d)|(?:aria-pressed|aria-expanded|focus-visible):[\w-]*sky-/i);
    return html;
  }

  it.each(locales)('explains penetration in the waterfall, layer table and expanded equation in %s', locale => {
    const summary = simulation();
    const fire = summary.byType[1]!;
    Object.assign(fire, {
      afterShift: 6000, enemyPenPct: 15, effectiveResistPct: 75, additionalDrPct: 60, totalDrPct: 60,
      enemyPenSource: 'custom', totalTakenMult: 0.1,
    } satisfies Partial<DefenceDamageTypeBreakdown>);
    const html = render(locale, summary);
    const flow = html.split('calcs-mitigation-waterfall')[1]!.split('</section>')[0]!;
    expect(flow).toContain(locale === 'en' ? 'Eff. Resist 75% (90% − 15% Pen)' : '有效抗性 75%（面板 90% − 穿透 15%）');
    expect(flow).toContain(locale === 'en' ? 'Resist 90%' : '抗性 90%');
    const cell = html.split('calcs-mitigation-row-fire')[1]!.split('</tr>')[0]!.replace(/<[^>]*>/g, '');
    expect(cell).toContain(locale === 'en' ? '90% − Pen 15% → Eff. 75%' : '90% − 穿透 15% → 有效 75%');
    expect(cell).toContain({
      en: 'Armour 0% · Add. +60%', 'zh-CN': '护甲 0% · 额外 +60%', 'zh-TW': '護甲 0% · 額外 +60%',
    }[locale]);
    expect(html).toContain({
      en: 'Armour 50% · Add. +12% · Overwhelm −2%',
      'zh-CN': '护甲 50% · 额外 +12% · 碾压 −2%',
      'zh-TW': '護甲 50% · 額外 +12% · 壓制 −2%',
    }[locale]);
    const equation = html.split('calcs-penetration-equation')[1]!.split('</div>')[0]!;
    expect(equation).toContain(locale === 'en'
      ? 'Panel Resist 90% − Pen 15% = Effective Resist 75% (×0.25)'
      : '面板抗性 90% − 穿透 15% = 有效抗性 75%（抗性倍率 ×0.25）');
    fire.rawResistPct = 10;
    fire.effectiveResistPct = game === 'poe2' ? 0 : -5;
    const low = render(locale, summary).split('calcs-penetration-equation')[1]!.split('</div>')[0]!;
    if (game === 'poe2') {
      expect(low).toContain(locale === 'en' ? 'Effective Resist 0% (×1.00) (0% floor)' : '有效抗性 0%（抗性倍率 ×1.00）（下限 0%）');
    } else {
      expect(low).toContain('-5%');
      expect(low).not.toMatch(/floor|下限/);
    }
    expect(render(locale, simulation())).not.toMatch(/calcs-penetration-(equation|source)/);
  });

  it.each(locales)('prioritizes calculated penetration provenance and resolves legacy sources in %s', locale => {
    const summary = simulation();
    const fire = summary.byType[1]!;
    const preset = findBossSkillPreset(game, game === 'poe1' ? 'atziri_flameblast' : 'poe2_arbiter_flame_corridor')!;
    const presetPen = preset.penetration?.Fire ?? 15;
    const name = localizeText(preset.name, locale);
    const labels = {
      en: [
        `Penetration source: Boss preset "${name}"`,
        'Penetration source: Custom Enemy Penetration in Configuration',
        'Penetration source: Default Pinnacle / Uber boss penetration',
      ],
      'zh-CN': [
        `穿透来源：首领技能预设「${name}」`,
        '穿透来源：配置页「敌方抗性穿透」自定义输入',
        '穿透来源：巅峰或终极首领默认穿透（未选定具体技能预设）',
      ],
      'zh-TW': [
        `穿透來源：頭目技能預設「${name}」`,
        '穿透來源：設定頁「敵方抗性穿透」自訂輸入',
        '穿透來源：巔峰或終極頭目預設穿透（未選定具體技能預設）',
      ],
    }[locale];
    function source(raw = {}) {
      return render(locale, summary, raw).split('calcs-penetration-source')[1]!.split('</div>')[0]!.split('>')[1]!.replaceAll('&quot;', '"');
    }
    summary.isCustomHit = false;
    fire.afterShift = 6000;
    fire.enemyPenPct = presetPen;
    fire.effectiveResistPct = 90 - presetPen;
    fire.enemyPenPresetId = preset.id;
    fire.enemyPenSource = 'preset';
    expect(source()).toBe(labels[0]);
    fire.enemyPenSource = 'custom';
    expect(source()).toBe(labels[1]);
    fire.enemyPenSource = 'boss_tier';
    expect(source({ enemyFirePen: presetPen })).toBe(labels[2]);

    delete fire.enemyPenSource;
    delete fire.enemyPenPresetId;
    summary.presetId = preset.id;
    expect(source({ enemyFirePen: presetPen })).toBe(game === 'poe1' ? labels[0] : labels[1]);
    fire.enemyPenPct = 10;
    fire.effectiveResistPct = 80;
    expect(source({ enemyFirePen: 10 })).toBe(labels[1]);
    summary.presetId = '';
    expect(source()).toBe(labels[2]);
    summary.isCustomHit = true;
    expect(source()).toBe(labels[1]);
  });

  it.each(locales)('shows localized provenance badges on boss cards and reference-profile notice only for reference presets in %s', locale => {
    const refId = game === 'poe1' ? 'exarch_incineration' : 'poe2_arbiter_flame_corridor';
    const refHtml = render(locale, simulation(), { bossSkillPreset: refId });
    expect(refHtml).toContain(`data-testid="calcs-boss-card-source-${refId}"`);
    expect(refHtml).toContain('data-testid="calcs-reference-preset-notice"');
    expect(refHtml).toContain({ en: 'Reference', 'zh-CN': '参考压测', 'zh-TW': '參考壓測' }[locale]);

    if (game === 'poe1') {
      const upstreamHtml = render(locale, simulation(), { bossSkillPreset: 'shaper_ball' });
      expect(upstreamHtml).toContain('data-testid="calcs-boss-card-source-shaper_ball"');
      expect(upstreamHtml).toContain({ en: 'Verified', 'zh-CN': '上游校准', 'zh-TW': '上游校準' }[locale]);
      expect(upstreamHtml).not.toContain('data-testid="calcs-reference-preset-notice"');
    }
  });

  it.each(locales)('localizes Eternal Damnation and shows the 90% cap without an uncapped subtotal in %s', locale => {
    const summary = simulation();
    const lightning = summary.byType[3]!;
    lightning.armourDrPct = 37;
    lightning.additionalDrPct = 60;
    lightning.totalDrPct = 90;
    lightning.additionalDrSources = [
      { source: 'Endurance Charges (3)', type: 'BASE', value: 12 },
      { source: 'Item: Eternal Damnation', type: 'BASE', value: 48 },
    ];
    const html = render(locale, summary);
    expect(html).toContain({ en: 'Item: Eternal Damnation', 'zh-CN': '装备：永恒诅咒', 'zh-TW': '裝備：永恆詛咒' }[locale]);
    expect(localizeBreakdownSource('Eternal Damnation', locale, game)).toBe({
      en: 'Eternal Damnation', 'zh-CN': '永恒诅咒', 'zh-TW': '永恆詛咒',
    }[locale]);
    expect(html).toContain('97% → ');
    expect(html).toContain({ en: 'Total DR 90% (90% cap)', 'zh-CN': '总减伤 90%（上限 90%）', 'zh-TW': '總減傷 90%（上限 90%）' }[locale]);

    lightning.uncappedDrPct = 80;
    lightning.drCapPct = 60;
    lightning.totalDrPct = 60;
    const customCapHtml = render(locale, summary);
    expect(customCapHtml).toContain({
      en: 'Armour + Add. DR Additive · Cap 60%',
      'zh-CN': '护甲+额外减伤同池加法 · 上限 60%',
      'zh-TW': '護甲+額外減傷同池加法 · 上限 60%',
    }[locale]);
    expect(customCapHtml).toContain({
      en: 'Uncapped 80% → Capped 60%',
      'zh-CN': '未封顶合计 80% → 封顶 60%',
      'zh-TW': '未封頂合計 80% → 封頂 60%',
    }[locale]);
    expect(customCapHtml).toContain({
      en: 'Total DR 60% (60% cap)',
      'zh-CN': '总减伤 60%（上限 60%）',
      'zh-TW': '總減傷 60%（上限 60%）',
    }[locale]);
  });

  it.each(locales)('shows both recovery phases and the game-specific recharge delay in %s', locale => {
    const pools = {
      effectiveHitPool: 34217, life: 3000, lifeRegen: 900, netLifeRegen: 400, lifeRecharge: 100,
      energyShield: 1000, esRegen: 100, netEsRegen: 0, esRecharge: 250,
    };
    const html = render(locale, simulation(), {}, pools);
    expect(html).toContain('34,217');
    expect(html).toContain({ en: 'Effective Hit Pool', 'zh-CN': '有效生命池', 'zh-TW': '有效生命池' }[locale]);
    expect(html).toContain('data-testid="calcs-recovery-phase-panel"');
    expect(html).not.toContain('viewBox="0 0 600 150"');
    expect(html.match(/data-fill-delay=/g)).toHaveLength(2);
    expect(html).toContain(`data-fill-delay="${game === 'poe1' ? 27 : 53}" data-fill-10s="100"`);
    expect(html).toContain(`data-testid="calcs-recharge-start" data-pin-pct="${game === 'poe1' ? 27 : 53}"`);
    expect(html).toContain('data-fill-delay="0" data-fill-10s="100"');
    expect(html).toContain('data-testid="calcs-recharge-start" data-pin-pct="0"');
    const delay = game === 'poe1' ? 2 : 4;
    const unit = locale === 'en' ? 's' : '秒';
    const full = locale === 'en' ? 's to full' : locale === 'zh-CN' ? ' 秒回满' : ' 秒回滿';
    expect(html).toContain(`${delay}${unit}`);
    expect(html).toContain(`5${unit}: ${game === 'poe1' ? 75 : 25}%`);
    expect(html).toContain(`10${unit}: 100%`);
    expect(html).toContain(`${game === 'poe1' ? '6.4' : '6.8'}${full}`);
    expect(html).toContain(`${delay + 4}.0${full}`);
    expect(html).toContain({ en: 'Recharge Starts', 'zh-CN': '开始充能', 'zh-TW': '開始充能' }[locale]);
    const stalled = render(locale, simulation(), {}, { life: 100, netLifeRegen: -1 });
    expect(stalled).toContain({ en: 'No net recovery', 'zh-CN': '无法回满', 'zh-TW': '無法回滿' }[locale]);
    expect(stalled).not.toMatch(/calcs-recharge-start|NaN|Infinity/);
    expect(render(locale, undefined, {}, pools)).not.toContain('calcs-recovery-phase-panel');
  });

  it.each(locales)('delays Eternal Youth recharge even with no Energy Shield in %s', locale => {
    const html = render(locale, simulation(), {}, {
      life: 1000, lifeRegen: 0, netLifeRegen: 0, lifeRecharge: 200, energyShield: 0, esRechargeDelay: 2,
    });
    expect(html).toContain({ en: '7.0s to full', 'zh-CN': '7.0 秒回满', 'zh-TW': '7.0 秒回滿' }[locale]);
    expect(html).toContain('data-testid="calcs-recharge-start" data-pin-pct="0"');
    expect(html).toContain('left:min(0%, 100% - 2px)');
    expect(html).toContain({ en: 'Recharge Starts · 2s', 'zh-CN': '开始充能 · 2秒', 'zh-TW': '開始充能 · 2秒' }[locale]);
    expect(html).toContain('data-fill-delay="0" data-fill-10s="100"');
  });

  it.each(locales)('offsets recharge with ongoing Energy Shield degeneration in %s', locale => {
    const pools = { life: 0, energyShield: 1000, esRegen: 0, esRecharge: 100, esRechargeDelay: 2 };
    const unit = locale === 'en' ? 's' : '秒';
    const partial = render(locale, simulation(), {}, { ...pools, netEsRegen: -50 });
    expect(partial).toContain({ en: '22.0s to full', 'zh-CN': '22.0 秒回满', 'zh-TW': '22.0 秒回滿' }[locale]);
    expect(partial).toContain(`-50 → 50/${unit}`);
    expect(partial).toContain('data-fill-delay="0" data-fill-10s="40"');
    expect(partial).toContain('data-testid="calcs-recharge-start" data-pin-pct="0"');
    expect(partial).toContain('left:min(0%, 100% - 2px)');
    const stalled = render(locale, simulation(), {}, { ...pools, netEsRegen: -150 });
    expect(stalled).toContain({ en: 'No net recovery', 'zh-CN': '无法回满', 'zh-TW': '無法回滿' }[locale]);
    expect(stalled).toContain(`-150 → -50/${unit}`);
    expect(stalled).toContain('data-fill-delay="0" data-fill-10s="0"');
  });

  it.each([5, 10])('shows only one checkpoint when recharge starts at %i seconds', esRechargeDelay => {
    const html = render('en', simulation(), {}, { life: 100, lifeRegen: 100, lifeRecharge: 10, esRechargeDelay });
    expect(html).toContain('1.0s to full');
    expect(html.match(/(?:5|10)s: 100%/g)).toHaveLength(2);
  });

  it('caps the recovery track at ten seconds for longer recharge delays', () => {
    const html = render('en', simulation(), {}, { life: 100, lifeRegen: 5, lifeRecharge: 10, esRechargeDelay: 12 });
    expect(html).not.toContain('calcs-recharge-start');
    expect(html).toContain('data-fill-delay="60" data-fill-10s="50"');
    expect(html).toContain('10s: 50%');
  });

  it.each(locales)('shows remaining and absorbed shares for all six active pools in %s', locale => {
    const summary = simulation();
    Object.assign(summary.pools, { guardBefore: 100, wardBefore: 80, nightguardBefore: 200, nightguardRemaining: 75 });
    const html = render(locale, summary);
    expect(html).toContain('data-testid="calcs-pool-bars"');
    expect(html).not.toMatch(/viewBox="0 0 84 84"|stroke-dasharray/);
    const bars = html.slice(html.indexOf('calcs-pool-bars'), html.indexOf('calcs-mitigation-waterfall'));
    for (const readout of ['6,489 / 6,492 (100%)', '0 / 1,356 (0%)', '500 / 500 (100%)',
      '0 / 100 (0%)', '0 / 80 (0%)', '75 / 200 (38%)']) {
      expect(bars).toContain(readout);
    }
    expect(bars).toContain('width:37.5%');
    expect(bars).toContain('width:62.5%');
    expect(bars).toContain(locale === 'en' ? 'Absorbed 125' : '吸收 125');
  });

  it('compares all five maximum hits against the largest hit', () => {
    const html = render('en', simulation());
    const grid = html.slice(html.indexOf('calcs-max-hit-grid'), html.indexOf('calcs-hit-simulator'));
    expect(grid.match(/border-l-\[3px\]/g)).toHaveLength(5);
    expect(grid.match(/width:100%/g)).toHaveLength(4);
    expect(grid.slice(grid.indexOf('calcs-weakest-max-hit'))).toContain('width:10%');
  });

  it.each(locales)('shows a Chieftain-style damage shift, survival and localized layer sources in %s', locale => {
    const summary = simulation();
    const html = render(locale, summary, { enemyPhysicalDamage: 10000, enemyDamageType: 'Melee' });
    expect(html).toContain('data-testid="calcs-mitigation-waterfall"');
    expect(html).not.toContain('calcs-recovery-phase-panel');
    const flow = html.slice(html.indexOf('calcs-mitigation-waterfall'), html.indexOf('calcs-mitigation-layers'));
    expect(flow).toContain({ en: 'After Shifts', 'zh-CN': '转伤后', 'zh-TW': '轉傷後' }[locale]);
    expect(flow).toContain({ en: 'Layered Mitigation Waterfall', 'zh-CN': '逐层减伤瀑布漏斗', 'zh-TW': '逐層減傷瀑布漏斗' }[locale]);
    expect(flow).toContain('data-testid="calcs-shift-physical-fire"');
    expect(flow).toContain('data-testid="calcs-shift-physical-lightning"');
    expect(flow).not.toMatch(/NaN|Infinity|calcs-shift-physical-cold|<svg|<path/);
    expect(flow).toContain('width:40%');
    expect(flow).toContain('width:6%');
    expect(flow).toContain('-74.1%');
    expect(flow).toContain('-85.0%');
    for (const type of types) {
      expect(html).toContain(`data-testid="calcs-mitigation-row-${type.toLowerCase()}"`);
      expect(html).toContain(`data-testid="calcs-custom-hit-${type.toLowerCase()}"`);
      expect(html).toContain(`data-testid="calcs-custom-pen-${type === 'Physical' ? 'overwhelm' : type.toLowerCase()}"`);
    }
    expect(html).toMatch(/(?:Chaos|混沌)<span data-testid="calcs-weakest-max-hit"[^>]*>(?:Weakest|最弱)/);
    expect(html).toContain(locale === 'en' ? '✓ SURVIVES' : '✓ 存活');
    expect(html).toContain('6,489 / 6,492 (100%)');
    expect(html).toContain('-86.4%');
    expect(html).toMatch(/→(?:Fire|火焰) 40%/);
    expect(html).toMatch(/→(?:Lightning|闪电|閃電) 50%/);
    expect(html).toContain('90%');
    expect(html).toContain('-10%');
    expect(html).toContain('×0.72');
    expect(html).toContain('×0.2592');
    const drawer = renderToStaticMarkup(createElement(MitigationDetails, {
      locale, build: createEmptyBuild(game), row: summary.byType[0]!,
    }));
    checkLocale(drawer, locale);
    expect(drawer).toContain({ en: 'Fortify', 'zh-CN': '护体', 'zh-TW': '護體' }[locale]);
    expect(drawer).toContain({ en: 'Taunt', 'zh-CN': '嘲讽', 'zh-TW': '嘲諷' }[locale]);
    expect(drawer).toContain('-20% · ×0.80');
    expect(drawer).toContain({ en: 'Total shifted out 90% / 100%', 'zh-CN': '合计转出 90% / 100%', 'zh-TW': '合計轉出 90% / 100%' }[locale]);
    expect(drawer).toContain('7,213');
    expect(drawer).toMatch(/Endurance Charges|耐力球/);
    expect(drawer).toContain('+12%');
  });

  it.each(locales)('shows only active buffers with localized rules, hit impacts and provenance in %s', locale => {
    const summary = simulation();
    expect(render(locale, summary)).not.toContain('calcs-defence-buffers');
    summary.activeBuffers = [];
    expect(render(locale, summary)).not.toContain('calcs-defence-buffers');
    summary.activeBuffers = [
      { id: 'guard', kind: 'guard', stacking: 'buffer', labelEn: '[Key|Guard]', labelZh: '[Key|守护]', labelZhTw: '[Key|守護]',
        value: '75% · 5,000', hitImpactEn: '[Key|Absorbs 186]', hitImpactZh: '[Key|本击分担 186]', hitImpactZhTw: '[Key|本擊分擔 186]',
        sources: [{ source: 'Custom Modifiers', value: 75, type: 'BASE' }] },
      { id: 'mom', kind: 'mom', stacking: 'additive_capped', labelEn: 'Mind over Matter', labelZh: '心灵升华', labelZhTw: '心靈昇華',
        value: '30% · 1,240', hitImpactEn: 'Mana spent 125', hitImpactZh: '消耗魔力 125', hitImpactZhTw: '消耗魔力 125' },
      { id: 'prevent', kind: 'prevented_life_loss', stacking: 'multiplicative', labelEn: 'Prevented Life Loss',
        labelZh: '阻止生命损失', labelZhTw: '阻止生命損失', value: '40% (−186/s)' },
      { id: 'recoup', kind: 'recoup', stacking: 'additive_signed', labelEn: 'Recoup', labelZh: '补偿', labelZhTw: '補償', value: '24%' },
    ];
    const html = render(locale, summary);
    const strip = html.slice(html.indexOf('calcs-defence-buffers'), html.indexOf('calcs-mitigation-waterfall'));
    expect(strip).not.toContain('[Key|');
    const expected = {
      en: ['Guard', 'Pool Buffer', 'Absorbs 186', 'Custom Modifiers', 'Mind over Matter', 'Additive (Capped)', 'Mana spent 125',
        'Prevented Life Loss', 'Multiplicative', '−186/s', 'Recoup', '>Additive<'],
      'zh-CN': ['守护', '护盾/分流缓冲', '本击分担 186', '自定义词缀', '心灵升华', '同池加法', '消耗魔力 125',
        '阻止生命损失', '独立乘算', '−186/秒', '补偿', '同池加减'],
      'zh-TW': ['守護', '護盾/分流緩衝', '本擊分擔 186', '自訂詞綴', '心靈昇華', '同池加法', '消耗魔力 125',
        '阻止生命損失', '獨立乘算', '−186/秒', '補償', '同池加減'],
    }[locale];
    for (const label of [...expected, '75% · 5,000', '30% · 1,240', '24%']) expect(strip).toContain(label);
  });

  it.each(locales)('expands the dominant shifted hit with its capped layers and reverse max hit in %s', locale => {
    const summary = simulation();
    const lightning = summary.byType[3]!;
    Object.assign(lightning, {
      appliedArmourPct: 100, appliedArmour: 50000, armourDrPct: 82.2, additionalDrPct: 40, uncappedDrPct: 122.2,
      totalDrPct: 90, totalTakenMult: 0.01, finalTaken: 50, maxHitTaken: 50000,
    });
    lightning.maxHitBreakdown = {
      usedPool: 5000, overallTakenMult: 0.1, enemyDamageMult: 1,
      splits: [
        { toType: 'Cold', sharePct: 20, usablePool: 5000, incomingAtMax: 10000, armourDrAtMaxPct: 0, totalDrAtMaxPct: 0,
          takenMultAtMax: 0.3, takenAtMax: 3000 },
        { toType: 'Lightning', sharePct: 80, usablePool: 5000, incomingAtMax: 40000, armourDrAtMaxPct: 10, totalDrAtMaxPct: 50,
          takenMultAtMax: 0.05, takenAtMax: 2000 },
      ],
    };
    const html = render(locale, summary);
    const layers = html.split('data-testid="calcs-mitigation-layers"')[1]!;
    expect(layers.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(layers).toMatch(/calcs-mitigation-row-lightning[^]*?aria-expanded="true"/);
    const details = layers.split('data-testid="calcs-mitigation-formula"')[1]!;
    const labels = {
      en: ['Lightning · Damage equation', 'Shifted in +5,000', 'Additive · Cap 100%', 'Armour + Add. DR Additive · Cap 90%',
        '100% Armour applies', 'Uncapped 122.2% → Capped 90%', 'Resistance −4,500', 'Armour + DR −450', 'Additive Sum', 'Independent Multiplicative'],
      'zh-CN': ['闪电 · 承伤公式', '转入 +5,000', '同池加法 · 上限 100%', '护甲+额外减伤同池加法 · 上限 90%',
        '护甲套用比例 100%', '未封顶合计 122.2% → 封顶 90%', '抗性挡伤 −4,500', '减伤挡伤 −450', '同池加减', '不可相加 · 逐项相乘'],
      'zh-TW': ['閃電 · 承傷公式', '轉入 +5,000', '同池加法 · 上限 100%', '護甲+額外減傷同池加法 · 上限 90%',
        '護甲套用比例 100%', '未封頂合計 122.2% → 封頂 90%', '抗性擋傷 −4,500', '減傷擋傷 −450', '同池加減', '不可相加 · 逐項相乘'],
    }[locale];
    for (const label of labels) expect(details).toContain(label);
    expect(details).not.toContain('[Key|');
    const reverse = details.split('data-testid="calcs-maxhit-reverse-table"')[1]!.split('</footer>')[0]!;
    expect(reverse).toContain('overflow-x-auto');
    expect(reverse).toContain({ en: '20% → Cold', 'zh-CN': '20% → 冰霜', 'zh-TW': '20% → 冰冷' }[locale]);
    expect(reverse).toContain({ en: '80% → Lightning', 'zh-CN': '80% → 闪电', 'zh-TW': '80% → 閃電' }[locale]);
    for (const value of ['5,000', '40,000', '10% / 50%', '×0.050', '2,000']) expect(reverse).toContain(value);
    expect(reverse.replace(/<[^>]+>/g, '')).toContain({
      en: 'Total Pool Used 5,000 ÷ Overall Taken Multiplier ×0.1000 = Max Hit 50,000',
      'zh-CN': '动用总承受池 5,000 ÷ 综合承伤倍率 ×0.1000 = 最大单次承伤 50,000',
      'zh-TW': '動用總承受池 5,000 ÷ 綜合承傷倍率 ×0.1000 = 最大單次承傷 50,000',
    }[locale]);
    lightning.maxHitBreakdown.enemyDamageMult = 0.8;
    lightning.maxHitTaken = 62500;
    expect(render(locale, summary)).toContain('×0.8000 = ');
    lightning.maxHitBreakdown.splits = [];
    expect(render(locale, summary)).not.toContain('calcs-maxhit-reverse-table');
  });

  it.each(locales)('reports gross incoming shifts before outgoing shifts and renders real Chaos Inoculation immunity in %s', locale => {
    const summary = simulation();
    const fire = summary.byType.find(r => r.damageType === 'Fire')!;
    // 1,000 Physical + 1,000 Fire; 50% Physical taken as Fire (+500 in), 20% Fire taken as Chaos (-200 out) => 1,300 afterShift.
    Object.assign(fire, {
      incomingRaw: 1000,
      afterShift: 1300,
      shiftedOut: [{ to: 'Chaos', pct: 20, sources: [{ source: 'Base', value: 20 }] }],
    });
    for (const row of summary.byType) if (row !== fire) row.afterShift = 100;
    const html = render(locale, summary);
    expect(html).toContain({ en: 'Shifted in +500', 'zh-CN': '转入 +500', 'zh-TW': '轉入 +500' }[locale]);
    expect(html).not.toContain('+300');

    // Negative net change: 1,000 Fire, +10 shifted in from Physical, 50% shifted out (-500) => 510 afterShift (< 1000).
    Object.assign(fire, {
      incomingRaw: 1000,
      afterShift: 510,
      shiftedOut: [{ to: 'Chaos', pct: 50, sources: [{ source: 'Base', value: 50 }] }],
    });
    expect(render(locale, summary)).toContain({ en: 'Shifted in +10', 'zh-CN': '转入 +10', 'zh-TW': '轉入 +10' }[locale]);

    // Real calculateBuild Chaos Inoculation output: no 0 ÷ ×0.0000 or 1,000,000,000,000.
    const ciBuild = createEmptyBuild(game);
    ciBuild.config.customMods = 'Chaos Inoculation\n+4000 to maximum Energy Shield';
    ciBuild.config.rawInputs = {
      enemyPhysicalDamage: 0,
      enemyFireDamage: 0,
      enemyColdDamage: 0,
      enemyLightningDamage: 0,
      enemyChaosDamage: 1000,
      enemyDamageType: 'Chaos',
    };
    const ciOut = calculateBuild(ciBuild);
    const ciHtml = renderToStaticMarkup(createElement(DefenceMitigationPanel, {
      locale, build: ciBuild, defence: ciOut.defence, updateConfig: vi.fn(),
    }));
    checkLocale(ciHtml, locale);
    expect(ciHtml).not.toContain('0.0000');
    expect(ciHtml).not.toContain('1,000,000,000,000');
    expect(ciHtml).toContain(locale === 'en' ? 'Immune to this hit damage' : locale === 'zh-CN' ? '免疫该类击中伤害' : '免疫該類擊中傷害');

    if (game === 'poe2') {
      const ngBuild = createEmptyBuild('poe2');
      ngBuild.config.customMods = [
        'Base Maximum Nightguard is 100',
        '10000000000000% more Maximum Nightguard',
        'If you would lose Energy Shield or Life from taking Damage, Reserve that much Nightguard instead',
      ].join('\n');
      ngBuild.config.rawInputs = {
        enemyPhysicalDamage: 1000,
        enemyFireDamage: 0,
        enemyColdDamage: 0,
        enemyLightningDamage: 0,
        enemyChaosDamage: 0,
      };
      const expectedBound = { en: '≥ 1T', 'zh-CN': '≥ 1万亿', 'zh-TW': '≥ 1兆' }[locale];
      for (const enemyCritChance of [0, 5]) {
        ngBuild.config.rawInputs = { ...ngBuild.config.rawInputs, enemyCritChance };
        const ngOut = calculateBuild(ngBuild);
        const ngHtml = renderToStaticMarkup(createElement(DefenceMitigationPanel, {
          locale, build: ngBuild, defence: ngOut.defence, updateConfig: vi.fn(),
        }));
        checkLocale(ngHtml, locale);
        expect(ngHtml).not.toContain('1,000,000,000,000');
        const ehpHero = ngHtml.match(/data-testid="calcs-ehp"[\s\S]*?<\/button>/)?.[0] ?? '';
        expect(ehpHero).not.toContain('10,000,000');
        expect(ehpHero).toContain(expectedBound);
        expect(ngHtml).toContain(expectedBound);
      }
    }
  });

  it('prefers the first equal hit and explains when armour stops applying to physical hits', () => {
    const summary = simulation();
    for (const row of summary.byType) row.afterShift = 1000;
    Object.assign(summary.byType[0]!, { appliedArmourPct: 0, appliedArmour: 0, armourDrPct: 0, uncappedDrPct: 12 });
    const html = render('en', summary);
    expect(html).toContain('Physical · Damage equation');
    expect(html).toContain('0% Armour applies');
    expect(html).not.toContain('Uncapped');
    expect(html).not.toContain('calcs-maxhit-reverse-table');
  });

  it('flags amplified hits and gives small nonzero hits a visible bar', () => {
    const summary = simulation();
    summary.byType[0]!.finalTaken = 1250;
    summary.byType[1]!.finalTaken = 1;
    const html = render('en', summary);
    const flow = html.slice(html.indexOf('calcs-mitigation-waterfall'), html.indexOf('calcs-mitigation-layers'));
    expect(flow).toContain('+25.0%');
    expect(flow).toContain('border-rose-500');
    expect(flow).toContain('width:12.5%');
    expect(flow).toContain('width:2%');
  });

  it.each(locales)('shows the dodge restriction only for undodgeable hits in %s', locale => {
    const summary = simulation();
    const label = { en: 'Cannot Dodge', 'zh-CN': '无法躲避', 'zh-TW': '無法躲避' }[locale];
    summary.avoidanceSummary = { evadePct: 0, dodgePct: 0, blockPct: 0, suppressPct: 0, cannotBeDodged: true };
    expect(render(locale, summary)).toContain(label);
    summary.avoidanceSummary.cannotBeDodged = false;
    expect(render(locale, summary)).not.toContain(label);
  });

  it.each(locales)('shows boss cards, avoidance, stress controls and a lethal volley in %s', locale => {
    const summary = simulation();
    const bossSkillPreset = game === 'poe1' ? 'shaper_ball' : 'poe2_arbiter_orb_barrage';
    summary.presetId = bossSkillPreset;
    summary.rollMode = 'Max';
    summary.critMode = 'Always';
    summary.byType[0]!.effectiveMaxHitTaken = 48325;
    summary.hitCount = 3;
    summary.survivesAllHits = false;
    summary.expectedHitsBeforeDeath = 2.44;
    summary.enemyMissChancePct = 21;
    summary.timeBeforeDeathSec = 1.22;
    summary.unmitigatedDamagePct = 45.5;
    summary.avoidanceSummary = {
      evadePct: 0, dodgePct: 21, blockPct: 0, suppressPct: 0,
      cannotBeEvaded: true, cannotBeBlocked: true, cannotBeSuppressed: true,
    };
    summary.multiHitSteps = [1, 2, 3].map(hitIndex => ({
      hitIndex, incomingRaw: 10000, damageTaken: 3000, wardRemaining: 0, guardRemaining: 0,
      esRemaining: 0, manaRemaining: 500, lifeRemaining: Math.max(0, 7848 - 3000 * hitIndex), survived: hitIndex < 3,
    }));
    const html = render(locale, summary, {
      bossSkillPreset, enemyHitCount: 3, enemyHitIncludeRecovery: true,
      simPlayerShocked: true, simPlayerShockVal: 30, simPlayerCurse: 'Despair',
    });
    for (const id of ['survive-controls', 'roll-mode', 'crit-mode', 'hit-count-stepper', 'stress-toggles',
      'multihit-timeline', 'ehp-telemetry', 'boss-cards', `boss-card-${bossSkillPreset}`]) {
      expect(html).toContain(`data-testid="calcs-${id}"`);
    }
    expect(html).toContain({ en: '✕ LETHAL ON HIT #3', 'zh-CN': '✕ 连击致死 (第 3 击)', 'zh-TW': '✕ 連擊致死 (第 3 擊)' }[locale]);
    expect(html).toContain({ en: 'Unblockable', 'zh-CN': '无法格挡', 'zh-TW': '無法格擋' }[locale]);
    expect(html).toMatch(/-Hit Volley|连击 \d 次|連擊 \d 次/);
    expect(html).toContain('48,325');
    expect(html).toContain('45.5%');
    expect(html).toContain('1.22');
    expect(html).toContain('2.44');
  });

  it.each(locales)('uses supplied arithmetic before the fallback and compares all five DoT pools in %s', locale => {
    const { byType } = simulation();
    const row = byType[0]!;
    const renderDetails = () => renderToStaticMarkup(createElement(MitigationDetails, {
      locale, build: createEmptyBuild(game), row, rows: byType,
    }));
    const fallback = renderDetails();
    checkLocale(fallback, locale);
    expect(fallback).toContain('0.8 × 0.9');
    expect(fallback).toContain('259.2');
    expect(fallback).toContain('calcs-dot-pools');
    expect(fallback).toContain('64,920');
    row.formulaSteps = [{ id: 'raw', label: 'Raw', labelZh: '原始来伤', labelZhTw: '原始來傷', value: '10,001' }];
    const formula = renderDetails();
    checkLocale(formula, locale);
    expect(formula).toContain('10,001');
    expect(formula).not.toContain('0.8 × 0.9');
  });

  it.each([1, 3])('bounds legacy recovered pools and bar percentages after %i hits', hitCount => {
    const summary = simulation();
    Object.assign(summary.pools, { lifeBefore: 2000, lifeRemaining: 2700, lifeRemainingPct: 135, esRemaining: 1900 });
    summary.hitCount = hitCount;
    if (hitCount > 1) summary.multiHitSteps = Array.from({ length: hitCount }, (_, i) => ({
      hitIndex: i + 1, incomingRaw: 100, damageTaken: 100, wardRemaining: 0, guardRemaining: 0,
      esRemaining: 1900, manaRemaining: 500, lifeRemaining: 2700, survived: true,
    }));
    const html = render('en', summary);
    expect(html).toContain('2,000 / 2,000 (100%)');
    expect(html).toContain('1,356 / 1,356 (100%)');
    expect(html).not.toMatch(/135%|2,700 \/ 2,000|width:135%/);
  });

  it('shows the selected damage roll alongside the full card range', () => {
    const bossSkillPreset = game === 'poe1' ? 'shaper_ball' : 'poe2_arbiter_orb_barrage';
    const html = render('en', simulation(), { bossSkillPreset, enemyHitRollMode: 'Max' });
    expect(html).toContain(game === 'poe1' ? 'Shaper Ball · Cold 9,555' : 'Arbiter Cinder Orb Barrage · Fire 3,565');
    expect(html).toContain(game === 'poe1' ? '7,817–9,555' : '2,635–3,565');
  });

  it('offers reset for each isolated simulation setting', () => {
    const summary = { ...simulation(), isCustomHit: false };
    for (const key of SURVIVE_LAB_RAW_INPUT_KEYS) {
      expect(render('en', summary, { [key]: 1 })).toContain('calcs-hit-reset-btn');
    }
  });

  it.each(locales)('warns about lethal hits in %s', locale => {
    const summary = simulation();
    summary.survivesSingleHit = false;
    summary.pools.lifeRemaining = summary.pools.lifeRemainingPct = 0;
    const html = render(locale, summary);
    expect(html).toContain({ en: '✕ LETHAL', 'zh-CN': '✕ 会被秒杀', 'zh-TW': '✕ 會被秒殺' }[locale]);
    expect(html).toContain('0 / 6,492 (0%)');
    expect(html).not.toContain('✓');
  });

  it.each(locales)('retains the five cards and compact game-specific controls for legacy data in %s', locale => {
    const html = render(locale);
    expect(html).toContain('calcs-max-hit-grid');
    expect(html).toMatch(/(?:Physical|物理)<span data-testid="calcs-weakest-max-hit"/);
    expect(html.match(/5,100/g)).toHaveLength(3);
    expect(html).toContain('calcs-hit-simulator');
    expect(html).toContain(game === 'poe1' ? 'shaper_slam' : 'poe2_pinnacle_slam');
    expect(html).not.toContain(game === 'poe1' ? 'poe2_pinnacle_slam' : 'shaper_slam');
    expect(html).not.toMatch(/calcs-hit-survival-banner|calcs-mitigation-waterfall|calcs-mitigation-layers|calcs-custom-hit-physical/);
  });

  it('keeps a preset compact, including when it sets explicit zero damage', () => {
    const summary = simulation();
    summary.totalIncomingRaw = 0;
    const html = render('en', summary, {
      bossSkillPreset: game === 'poe1' ? 'shaper_slam' : 'poe2_pinnacle_slam', enemyFireDamage: 0,
    });
    expect(html).not.toMatch(/calcs-hit-survival-banner|calcs-mitigation-waterfall|calcs-custom-hit-physical/);
    expect(html).toContain('calcs-hit-reset-btn');
    expect(html).toContain('calcs-mitigation-layers');
  });

  it('localizes MORE mod item provenance and PoE 1 Foulborn/grafted item names in Chinese drawers', () => {
    if (game !== 'poe1') return;
    const summary = simulation();
    summary.enemyCritEffect = 1.015;
    summary.byType[0]!.additionalDrSources.push(
      { source: 'Item (Helmet): Witch\'s Head', value: 6, type: 'BASE' },
      { source: 'Item (Body Armour): Foulborn Lightning Coil', value: 4, type: 'BASE' },
    );
    summary.byType[0]!.multiplicativeFactors.push({
      id: 'more_DamageTakenWhenHit_0',
      labelEn: 'Less / More Damage Taken',
      labelZh: '承受伤害额外修正',
      labelZhTw: '承受傷害額外修正',
      multiplier: 0.8,
      pctDelta: -20,
      source: 'Item 1: Synthetic',
    });
    const cnBanner = render('zh-CN', summary);
    expect(cnBanner).toContain('含敌方平均暴击 ×1.015');
    const cnDrawer = renderToStaticMarkup(createElement(MitigationDetails, {
      locale: 'zh-CN', build: createEmptyBuild('poe1'), row: summary.byType[0]!,
    }));
    expect(cnDrawer).toContain('承受伤害额外修正');
    expect(cnDrawer).toContain('装备 #1: Synthetic');
    expect(cnDrawer).toContain('女巫之首');
    expect(cnDrawer).not.toContain('Item 1:');
  });

  it.each(locales)('localizes (+ ES), Config: Guard, synthetic mitigation factors, and PoE 2 Chaos Inoculation immunity in %s', locale => {
    const summary = simulation();
    summary.activeBuffers = [
      { id: 'guard', kind: 'guard', stacking: 'buffer', labelEn: 'Guard', labelZh: '护卫', labelZhTw: '防衛',
        value: '100% · 1,200', sources: [{ source: 'Config: Guard', value: 1200, type: 'BASE' }] },
      { id: 'mom', kind: 'mom', stacking: 'additive_capped', labelEn: 'Mana before Life', labelZh: '魔力优先承伤', labelZhTw: '魔力優先承傷',
        value: '30% · 1,000 (+ ES)' },
    ];
    const html = render(locale, summary);
    checkLocale(html, locale);
    expect(html).toContain(locale === 'en' ? '(+ ES)' : locale === 'zh-CN' ? '(+ 能量护盾)' : '(+ 能量護盾)');
    if (locale !== 'en') {
      expect(html).not.toContain('Config: Guard');
      expect(html).not.toContain('(+ ES)');
    }

    for (const rawSource of [
      'Config: Guard', 'Skill: Immortal Call', 'Keystone: Wind Dancer', 'Config: Spell Suppression',
      'Config: Ally Damage Transfer', 'Config: Companion Damage Transfer', 'Config: Non-Crit Damage Taken', 'Config: Crit / Non-Crit Taken',
    ]) {
      const label = localizeBreakdownSource(rawSource, locale, game);
      if (locale !== 'en') expect(label, rawSource).not.toMatch(/[a-zA-Z]/);
    }

    const chaosRow = {
      ...summary.byType[4]!,
      incomingRaw: 1000,
      afterShift: 1000,
      rawResistPct: -20,
      effectiveResistPct: -20,
      totalDrPct: 0,
      totalTakenMult: 0,
      finalTaken: 0,
    };
    const ciHtml = renderToStaticMarkup(createElement(MitigationDetails, {
      locale, build: createEmptyBuild('poe2'), row: chaosRow,
    }));
    checkLocale(ciHtml, locale);
    expect(ciHtml).toContain(locale === 'en' ? 'Resistance −1,000' : locale === 'zh-CN' ? '抗性挡伤 −1,000' : '抗性擋傷 −1,000');
  });
});

describe('breakdown jump targets', () => {
  it.each(['PoE 2 Rune (Helmet)', 'Unique (Boots)', 'Item 3: Rare', 'Flask (Flask 1)', 'Graft 1', 'Squire Helmet'])(
    'classifies %s as gear', source => expect(classifyBreakdownSourceCategory(source)).toBe('gear'),
  );

  it('prefers explicit nodes and recognizes passive sockets and equipment slots', () => {
    expect(resolveBreakdownSourceTarget('Tree: Test', 123)).toEqual({ kind: 'tree', nodeId: 123 });
    expect(resolveBreakdownSourceTarget('Item (Body Armour): Test')).toEqual({ kind: 'items', slot: 'Body Armour' });
    expect(resolveBreakdownSourceTarget('PoE 2 Rune (Helmet)')).toEqual({ kind: 'items', slot: 'Helmet' });
    expect(resolveBreakdownSourceTarget('Item (Unknown)')).toEqual({ kind: 'items' });
    expect(resolveBreakdownSourceTarget('Jewel (Belt)')).toEqual({ kind: 'items', slot: 'Belt' });
    const tree = getTreeForGame('poe1');
    const nodeId = Number(Object.keys(tree.nodes)[0]);
    expect(resolveBreakdownSourceTarget('Jewel (' + nodeId + ')', undefined, { tree })).toEqual({ kind: 'tree', nodeId });
    expect(resolveBreakdownSourceTarget('Jewel (123)')).toEqual({ kind: 'tree', nodeId: 123 });
  });

  it.each(['Radius Jewel', 'Threshold Jewel', 'Timeless Jewel'])('focuses %s sockets and falls back to Tree', prefix => {
    const source = `${prefix} (21984): Controlled Metamorphosis`;
    expect(classifyBreakdownSourceCategory(source)).toBe('tree');
    expect(resolveBreakdownSourceTarget(source)).toEqual({ kind: 'tree', nodeId: 21984 });
    expect(resolveBreakdownSourceTarget(source, 42)).toEqual({ kind: 'tree', nodeId: 42 });
    expect(resolveBreakdownSourceTarget(source, undefined, { tree: { ...getTreeForGame('poe2'), nodes: {} } }))
      .toEqual({ kind: 'tree' });
  });

  it('finds named passives ignoring case and jewel qualifiers, with a Tree fallback', () => {
    const source = 'Timeless Keystone: Transcendence (Militant Faith)';
    expect(classifyBreakdownSourceCategory(source)).toBe('tree');
    expect(resolveBreakdownSourceTarget(source)).toEqual({ kind: 'tree' });
    expect(resolveBreakdownSourceTarget('Cluster Jewel: New Item')).toEqual({ kind: 'tree' });
    const base = getTreeForGame('poe1');
    const node = { ...Object.values(base.nodes)[0]!, id: 42, name: { en: 'TRANSCENDENCE', zh: '超然' } };
    const tree = { ...base, nodes: { 42: node } };
    expect(resolveBreakdownSourceTarget(source, undefined, { tree })).toEqual({ kind: 'tree', nodeId: 42 });
  });

  it('links editable skill and config sources and leaves constants alone', () => {
    for (const source of ['Skill: Fireball', 'Aura: Grace']) {
      expect(resolveBreakdownSourceTarget(source)).toEqual({ kind: 'skills' });
    }
    for (const source of ['Config: Player Shocked', 'Endurance Charges (3)', 'Custom Modifiers']) {
      expect(resolveBreakdownSourceTarget(source)).toEqual({ kind: 'config' });
    }
    expect(resolveBreakdownSourceTarget('Base')).toBeNull();
  });
});

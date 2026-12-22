import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DefenceDamageTypeBreakdown, DefenceHitSimulationSummary, Locale } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { DefenceMitigationPanel, MitigationDetails } from '../components/DefenceMitigationPanel';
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
  const visible = html.replace(/<[^>]*>/g, ' ');
  if (locale === 'en') expect(visible).not.toMatch(/[\u4e00-\u9fff]/);
  else expect(visible).not.toMatch(/Weakest|SURVIVES|LETHAL|Additive|Multiplicative|Default Enemy|Fortify|Taunt|Custom Modifiers|Endurance Charges|Physical|Lightning|Chaos|\[\w+\|/i);
}

describe.each(['poe1', 'poe2'] as const)('Calcs hit simulator · %s', game => {
  function render(locale: Locale, mitigationBreakdown?: DefenceHitSimulationSummary, rawInputs = {}) {
    const build = createEmptyBuild(game);
    build.config.rawInputs = rawInputs;
    const defence = { ...createEmptyCalcOutput(build).defence, maxPhysHitTaken: 3200, maxEleHitTaken: 5100, mitigationBreakdown };
    const html = renderToStaticMarkup(createElement(DefenceMitigationPanel, { build, locale, defence, updateConfig: () => {} }));
    checkLocale(html, locale);
    return html;
  }

  it.each(locales)('shows a Chieftain-style damage shift, survival and localized layer sources in %s', locale => {
    const summary = simulation();
    const html = render(locale, summary, { enemyPhysicalDamage: 10000, enemyDamageType: 'Melee' });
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
    expect(drawer).toContain('-20% ×0.80');
    expect(drawer).toContain('7,213');
    expect(drawer).toMatch(/Endurance Charges|耐力球/);
    expect(drawer).toContain('+12%');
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
    expect(html).not.toMatch(/calcs-hit-survival-banner|calcs-mitigation-layers|calcs-custom-hit-physical/);
  });

  it('keeps a preset compact, including when it sets explicit zero damage', () => {
    const summary = simulation();
    summary.totalIncomingRaw = 0;
    const html = render('en', summary, {
      bossSkillPreset: game === 'poe1' ? 'shaper_slam' : 'poe2_pinnacle_slam', enemyFireDamage: 0,
    });
    expect(html).not.toMatch(/calcs-hit-survival-banner|calcs-custom-hit-physical/);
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
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Locale, PassiveTreeData } from '@webpob/core';
import * as data from '@webpob/data';
import { localizeText } from '@webpob/i18n';
import { calculateBuild } from './engine.js';
import { analyzeBuildDiagnostics } from './diagnostics.js';

afterEach(() => vi.restoreAllMocks());
const locales: Locale[] = ['en', 'zh-CN', 'zh-TW'];
function context(game: Build['game']) {
  const build = game === 'poe1' ? data.createSamplePoe1Build() : data.createSamplePoe2Build();
  const calc: CalcOutput = calculateBuild(build);
  build.level = 90;
  calc.defence.manaUnreserved = -1;
  calc.offence.skillType = 'Attack';
  calc.offence.hitChance = 70;
  calc.defence.life = 500;
  calc.defence.energyShield = 0;
  calc.defence.ward = 0;
  calc.defence.fireResist = 0;
  calc.defence.fireMaxResist = 75;
  return { build, calc };
}

describe('game-correct advice without survival promises', () => {
  it.each(['poe1', 'poe2'] as const)('uses the requested %s tree version and active socket context', game => {
    const { build, calc } = context(game);
    build.tree.treeVersion = 'audit-historical';
    build.tree.allocatedNodeIds = [900001];
    build.tree.weaponSet1NodeIds = [900002];
    build.tree.weaponSet2NodeIds = [900003];
    build.tree.socketedJewels = { 900001: 'occupied' };
    build.activeWeaponSet = 2;
    const baseTree = data.getTreeForGame(game);
    const socket = { id: 900003, name: { en: 'Socket', zh: '珠宝槽' }, kind: 'jewel' as const, stats: [], adjacent: [], x: 0, y: 0 };
    const historicalNodes: PassiveTreeData['nodes'] = { 900001: { ...socket, id: 900001 }, 900003: socket };
    const spy = vi.spyOn(data, 'getTreeForGame').mockImplementation((_game, version) => ({ ...baseTree, nodes: version === 'audit-historical' ? historicalNodes : {} }));
    const advice = analyzeBuildDiagnostics(build, calc).find(d => d.id === 'empty_jewel_sockets');
    expect(spy).toHaveBeenCalledWith(game, 'audit-historical');
    if (game === 'poe1') expect(advice).toBeUndefined();
    else {
      expect(advice?.title.en).toContain('1 Empty');
      for (const locale of locales) {
        const text = localizeText(advice!.detail, locale);
        expect(text).toMatch(/Timeless|永恒|永恆/);
        expect(text).not.toMatch(/Cluster|星团|星團/);
      }
      build.tree.socketedJewels[900003] = 'filled';
      expect(analyzeBuildDiagnostics(build, calc).some(d => d.id === 'empty_jewel_sockets')).toBe(false);
    }
  });

  it.each(['poe1', 'poe2'] as const)('keeps %s reservation, accuracy and survival advice conditional and localized', game => {
    const { build, calc } = context(game);
    const diagnostics = analyzeBuildDiagnostics(build, calc);
    for (const locale of locales) {
      const mana = localizeText(diagnostics.find(d => d.id === 'over_reserved_mana')!.detail, locale);
      const accuracy = localizeText(diagnostics.find(d => d.id === 'low_hit_chance')!.detail, locale);
      if (game === 'poe2') {
        expect(mana).not.toMatch(/Enlighten|启蒙|啟蒙/);
        expect(accuracy).not.toMatch(/Precision|精准|精準|Resolute Technique/);
        expect(localizeText(diagnostics.find(d => d.id === 'uncapped_ele_res')!.detail, locale)).toMatch(/Runes|符文/);
      } else {
        expect(mana).toMatch(/Enlighten|启蒙|啟蒙/);
        expect(accuracy).toMatch(/prevents critical|禁止暴击|禁止暴擊/);
      }
      expect(localizeText(diagnostics.find(d => d.id === 'low_hit_pool')!.detail, locale)).toMatch(/does not guarantee|并不保证|並不保證/);
      expect(localizeText(diagnostics.find(d => d.id === 'low_hit_pool')!.detail, locale)).not.toContain('to avoid endgame one-shots');
    }

    // Explicit idiomatic zh-TW diagnostics wording
    calc.defence.lightningResist = 10;
    calc.defence.lightningMaxResist = 75;
    calc.defence.spirit = 100;
    calc.defence.spiritUnreserved = -10;
    calc.defence.spiritReserved = 110;
    const twDiags = analyzeBuildDiagnostics(build, calc);
    expect(localizeText(twDiags.find(d => d.id === 'uncapped_ele_res')!.detail, 'zh-TW')).toContain('電抗缺');
    expect(localizeText(twDiags.find(d => d.id === 'uncapped_ele_res')!.detail, 'zh-TW')).toContain('透過');
    expect(localizeText(twDiags.find(d => d.id === 'low_hit_pool')!.detail, 'zh-TW')).toContain('恢復');
    if (game === 'poe2') {
      expect(localizeText(twDiags.find(d => d.id === 'over_reserved_spirit')!.detail, 'zh-TW')).toContain('項鍊');
    }
  });
});

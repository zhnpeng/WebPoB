import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { importBuildFromCode } from '@webpob/codec';
import type { Build, CalcOutput, CharacterClassDef, Poe2RunesDataset, TimelessJewelDataset } from '@webpob/core';
import {
  hydrateCompactTree, registerBaseItems, registerClassesData, registerGameConstants, registerGemsData,
  registerPassiveMods, registerPoe2RunesData, registerStatMatcher, registerTimelessJewelData,
  registerTreeData, registerUniques, type CompactBaseItemsPayload, type CompactGemsPayload,
  type CompactStatMatcherPayload, type CompactTreePayload, type CompactUniquesPayload,
  type GameConstantsOverride, type PassiveStructuredModsPayload,
} from '@webpob/data';
import { collectBuildModCoverage } from '../calcCoverage.js';
import { prepareCalcSetup } from '../calcSetup.js';
import { calculateBuild, evaluateCustomModLinesBatch, listPoe2TimelessModRawStats } from '../index.js';

vi.mock('../calcSetup.js', { spy: true });
vi.mock('../calcCoverage.js', { spy: true });

const fixtureIds = [
  'poe2-1_0-martial-artist-falling-thunder',
  'poe2-1_0-martial-artist-storm-wave',
  'poe2-1_0-infernalist-minions',
] as const;
const ninja = JSON.parse(readFileSync(new URL('../../../../fixtures/ninja/poe2-1_0-builds.json', import.meta.url), 'utf8')) as {
  builds: { id: string; pobCode: string }[];
};

function readData<T>(filename: string): T {
  return JSON.parse(readFileSync(new URL(`../../../../apps/web/public/data/${filename}`, import.meta.url), 'utf8')) as T;
}

function withCustomMods(build: Build, lines: readonly string[]): Build {
  return { ...build, config: { ...build.config, customMods: [build.config.customMods, ...lines].filter(Boolean).join('\n') } };
}

function getBuild(id: typeof fixtureIds[number]): Build {
  return importBuildFromCode(ninja.builds.find(entry => entry.id === id)!.pobCode).build;
}

function expectClose(output: CalcOutput, expected: CalcOutput, id: string) {
  for (const [name, actual, target] of [
    ['totalDps', output.offence.totalDps, expected.offence.totalDps],
    ['effectiveHitPool', output.defence.effectiveHitPool, expected.defence.effectiveHitPool],
    ['life', output.defence.life, expected.defence.life],
  ] as const) {
    if (actual !== target) expect(Math.abs(actual - target), `${id} ${name}: ${actual} versus ${target}`).toBeLessThanOrEqual(1e-6);
  }
}

let dataset: TimelessJewelDataset;
beforeAll(() => {
  registerTreeData(hydrateCompactTree(readData<CompactTreePayload>('poe2-tree-1_0.json')));
  registerClassesData('poe2', readData<{ classes: CharacterClassDef[] }>('poe2-classes.json').classes);
  registerGemsData('poe2', readData<CompactGemsPayload>('poe2-gems.json'));
  registerBaseItems(readData<CompactBaseItemsPayload>('poe2-bases.json'));
  registerUniques(readData<CompactUniquesPayload>('poe2-uniques.json'));
  registerPoe2RunesData(readData<Poe2RunesDataset>('poe2-runes.json'));
  registerGameConstants('poe2', readData<GameConstantsOverride>('poe2-constants.json'));
  registerStatMatcher(readData<CompactStatMatcherPayload>('poe2-stat-matcher.json'));
  registerPassiveMods(readData<PassiveStructuredModsPayload>('poe2-passive-mods-1_0.json'));
  dataset = readData<TimelessJewelDataset>('poe2-timeless-jewels.json');
  registerTimelessJewelData('poe2', dataset);
});

function notableEntries(jewel: 'undyingHate' | 'heroicTragedy') {
  return listPoe2TimelessModRawStats(jewel, '1_0', dataset).map(({ id, rawStatsEn }) => ({ id, lines: rawStatsEn }));
}

describe('PoE 2 Timeless scoring calculation', () => {
  it.each(fixtureIds)('preserves the full calculation output without UI rows or coverage for %s', id => {
    const build = getBuild(id);
    const full = calculateBuild(build);
    expect(full.breakdowns.length).toBeGreaterThan(0);
    expect(full.coverage).toBeDefined();
    vi.mocked(collectBuildModCoverage).mockClear();
    const fast = calculateBuild(build, { skipBreakdowns: true });
    expect(fast).toStrictEqual({ ...full, breakdowns: [], coverage: undefined });
    expect(collectBuildModCoverage).not.toHaveBeenCalled();
  });

  it.each(fixtureIds.slice(0, 2))('matches full calculations for all 66 Timeless notables for %s', id => {
    const build = getBuild(id);
    const undying = notableEntries('undyingHate');
    const heroic = notableEntries('heroicTragedy');
    expect(undying).toHaveLength(29);
    expect(heroic).toHaveLength(37);
    for (const [baseBuild, entries] of [[withCustomMods(build, ['+80 to Tribute']), undying], [build, heroic]] as const) {
      const { baseline, outputs } = evaluateCustomModLinesBatch(baseBuild, entries);
      expect(baseline).toStrictEqual(calculateBuild(baseBuild, { skipBreakdowns: true }));
      expect(Object.keys(outputs)).toHaveLength(entries.length);
      for (const entry of entries) {
        expectClose(outputs[entry.id]!, calculateBuild(withCustomMods(baseBuild, entry.lines)), entry.id);
      }
    }
  }, 60_000);

  it('shares one prepared setup across plain numeric notables and reruns setup for unsafe mods', () => {
    const build = getBuild(fixtureIds[1]);
    const audited = ['kalguur_notable2', 'kalguur_notable16', 'kalguur_notable19', 'kalguur_notable21',
      'kalguur_notable26', 'kalguur_notable32', 'kalguur_notable34', 'kalguur_notable37'];
    const entries = notableEntries('heroicTragedy').filter(entry => audited.includes(entry.id));
    expect(entries).toHaveLength(audited.length);
    const unsupported = [
      { id: 'attribute', lines: ['+15 to Intelligence'] },
      { id: 'tribute', lines: ['20% increased Tribute'] },
      { id: 'unknown', lines: ['20% increased Physical Damage', 'an unknown modifier'] },
      { id: 'scoped', lines: ['Unknown conditional effects:', '• 20% increased Physical Damage'] },
    ];
    vi.mocked(prepareCalcSetup).mockClear();
    const { outputs } = evaluateCustomModLinesBatch(build, [...entries, ...unsupported]);
    expect(prepareCalcSetup).toHaveBeenCalledTimes(2 + unsupported.length);
    for (const entry of [...entries, ...unsupported]) {
      expectClose(outputs[entry.id]!, calculateBuild(withCustomMods(build, entry.lines)), entry.id);
    }
  });

  it('uses both weapon sets when a main skill selects the other set', () => {
    const build = getBuild(fixtureIds[1]);
    const mainGroup = build.skills.find(group => group.id === build.mainSkillGroupId) ?? build.skills.find(group => group.enabled)!;
    build.activeWeaponSet = 1;
    build.skills = build.skills.map(group => group === mainGroup ? { ...group, slot: undefined, weaponSets: [2] } : group);

    const full = calculateBuild(build);
    const entry = { id: 'speed', lines: ['10% increased Attack Speed'] };
    vi.mocked(prepareCalcSetup).mockClear();
    const { baseline, outputs } = evaluateCustomModLinesBatch(build, [entry]);
    expect(vi.mocked(prepareCalcSetup).mock.calls.map(([input]) => input.activeWeaponSet)).toEqual([1, 2, 1, 2]);
    expect(baseline).toStrictEqual({ ...full, breakdowns: [], coverage: undefined });
    expectClose(outputs.speed!, calculateBuild(withCustomMods(build, entry.lines)), entry.id);
  });
});

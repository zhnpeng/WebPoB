import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createEmptyBuild,
  getGemsForGame,
  hydrateCompactTree,
  registerBaseItems,
  registerGemsData,
  registerLocaleOverlay,
  registerTreeData,
} from '@webpob/data';
import { localizeText } from '@webpob/i18n';
import { rankSupportGemsInWorker } from '../workers/calcWorkerClient';
import {
  applySpectreOrCompanionSelection,
  applySupportGemAddOrReplace,
  defaultGemLevelForAdd,
  getLocalizedGemStatLines,
  getSpectreSelectorKind,
  localizeGemTag,
  mergeAndSortGemsByDps,
  resolveSelectedSpectreOrCompanion,
  searchSpectreCompanionCatalog,
} from './skillsDpsAndSpectre';

const dataDir = path.resolve(__dirname, '../../public/data');
const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));

beforeAll(() => {
  registerTreeData(hydrateCompactTree(readJson('poe1-tree-3_30.json')));
  registerTreeData(hydrateCompactTree(readJson('poe2-tree-0_5.json')));
  registerGemsData('poe1', readJson('poe1-gems.json'));
  registerGemsData('poe2', readJson('poe2-gems.json'));
  registerBaseItems(readJson('poe1-bases.json'));
  registerBaseItems(readJson('poe2-bases.json'));
  registerLocaleOverlay('poe1', 'zh-TW', readJson('poe1-i18n-zh-TW.json'));
  registerLocaleOverlay('poe2', 'zh-TW', readJson('poe2-i18n-zh-TW.json'));
});

describe('SkillsTab Support DPS Sorter & Spectre/Companion UI Helpers', () => {
  it('ranks support gems via worker client and sorts picker items deterministically for PoE 1 & PoE 2', async () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const build = createEmptyBuild(game);
      build.level = 90;
      const activeGem = getGemsForGame(game).find(
        (g) => g.category === 'active' && g.name.en === (game === 'poe1' ? 'Arc' : 'Spark'),
      )!;
      build.skills = [
        {
          id: 'sg_1',
          label: 'Main',
          enabled: true,
          gems: [{ instanceId: 'g_1', gemId: activeGem.id, level: 20, quality: 0, enabled: true }],
        },
      ];
      build.mainSkillGroupId = 'sg_1';

      const ranked = await rankSupportGemsInWorker(build, 'sg_1', 30, 'zh-CN');
      expect(ranked.length).toBeGreaterThan(3);

      const allSupports = getGemsForGame(game).filter((g) => g.category === 'support');
      const unsorted = mergeAndSortGemsByDps(allSupports.slice(0, 15), ranked, false);
      expect(unsorted.map((x) => x.gem.id)).toEqual(allSupports.slice(0, 15).map((g) => g.id));

      const sorted = mergeAndSortGemsByDps(allSupports, ranked, true);
      expect(sorted[0]!.recommendation?.gem.id).toBe(ranked[0]!.gem.id);
      for (let i = 1; i < ranked.length; i++) {
        expect(sorted[i - 1]!.recommendation!.dpsDelta).toBeGreaterThanOrEqual(
          sorted[i]!.recommendation!.dpsDelta,
        );
      }
    }
  });

  it('applies Add & Replace support actions with game-accurate default levels', () => {
    const build = createEmptyBuild('poe1');
    const arc = getGemsForGame('poe1').find((g) => g.id === 'poe1_arc')!;
    const normalSup = getGemsForGame('poe1').find(
      (g) => g.id === 'poe1_supportaddedlightningdamage',
    )!;
    const awkSup = getGemsForGame('poe1').find(
      (g) => g.id === 'poe1_supportawakenedaddedlightningdamage',
    )!;
    const poe2Sup = getGemsForGame('poe2').find((g) => g.category === 'support')!;

    expect(defaultGemLevelForAdd(normalSup)).toBe(20);
    expect(defaultGemLevelForAdd(awkSup)).toBe(5);
    expect(defaultGemLevelForAdd(poe2Sup)).toBe(1);

    build.skills = [
      {
        id: 'sg_1',
        label: 'Main',
        enabled: true,
        gems: [{ instanceId: 'g_arc', gemId: arc.id, level: 20, quality: 0, enabled: true }],
      },
    ];

    const added = applySupportGemAddOrReplace(build, 'sg_1', normalSup);
    expect(added.skills[0]!.gems).toHaveLength(2);
    expect(added.skills[0]!.gems[1]!.gemId).toBe(normalSup.id);
    expect(added.skills[0]!.gems[1]!.level).toBe(20);

    // Give it 20% quality, then one-click replace with Awakened version -> keeps slot & quality, sets Lv.5
    added.skills[0]!.gems[1]!.quality = 20;
    const targetInstId = added.skills[0]!.gems[1]!.instanceId;
    const replaced = applySupportGemAddOrReplace(added, 'sg_1', awkSup, targetInstId);
    expect(replaced.skills[0]!.gems).toHaveLength(2);
    expect(replaced.skills[0]!.gems[1]).toMatchObject({
      instanceId: targetInstId,
      gemId: awkSup.id,
      level: 5,
      quality: 20,
      enabled: true,
    });
  });

  it('detects Spectre/Companion gems, searches trilingually (EN/ZH-CN/ZH-TW), and updates state cleanly', () => {
    const rs1 = getGemsForGame('poe1').find((g) => g.id === 'poe1_raisespectre')!;
    const rs1Alt = getGemsForGame('poe1').find((g) => g.id === 'poe1_raisespectrealtx')!;
    const s2 = getGemsForGame('poe2').find((g) => g.id === 'poe2_summonspectre')!;
    const tb2 = getGemsForGame('poe2').find((g) => g.id === 'poe2_tamebeast')!;
    const sb2 = getGemsForGame('poe2').find((g) => g.id === 'poe2_summonbeast')!;

    expect(getSpectreSelectorKind(rs1)).toBe('poe1-spectre');
    expect(getSpectreSelectorKind(rs1Alt)).toBe('poe1-spectre');
    expect(getSpectreSelectorKind(s2)).toBe('poe2-spectre');
    expect(getSpectreSelectorKind(tb2)).toBe('poe2-companion');
    expect(getSpectreSelectorKind(sb2)).toBe('poe2-companion');

    // Trilingual search across EN, ZH-CN, and ZH-TW
    expect(
      searchSpectreCompanionCatalog('poe1', '鍛造霜衛', 'all', 'zh-TW')[0]?.id,
    ).toBe('Metadata/Monsters/LeagueCrucible/Cold/Pyromaniac');
    expect(
      searchSpectreCompanionCatalog('poe1', '幸运', 'aura', 'zh-CN')[0]?.id,
    ).toBe('Metadata/Monsters/LeagueAzmeri/SpecialCorpses/KudukuHigh');
    expect(
      searchSpectreCompanionCatalog('poe2', 'Frozen Mandibles', 'damage', 'en')[0]?.id,
    ).toBe('Metadata/Monsters/NettleAnt/NettleAntSummoned');
    expect(
      searchSpectreCompanionCatalog('poe2', '荊棘恐喙鳥', 'damage', 'zh-TW')[0]?.id,
    ).toBe('Metadata/Monsters/StonebackRhoa/BrambleRhoa');

    // State update + clear for PoE 1 (syncs rawInputs.spectreIds) and PoE 2 (syncs nameSpec + skillMinion)
    let b1 = createEmptyBuild('poe1');
    b1.skills = [
      {
        id: 'sg_rs',
        label: 'Spectres',
        enabled: true,
        gems: [{ instanceId: 'g_rs', gemId: 'poe1_raisespectre', level: 20, quality: 0, enabled: true }],
      },
    ];
    b1 = applySpectreOrCompanionSelection(
      b1,
      'sg_rs',
      'g_rs',
      'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/TigerHigh',
    );
    expect(b1.skills[0]!.gems[0]!.skillMinion).toBe(
      'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/TigerHigh',
    );
    expect(b1.config.rawInputs?.spectreIds).toBe(
      'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/TigerHigh',
    );
    expect(
      localizeText(resolveSelectedSpectreOrCompanion(b1, b1.skills[0]!.gems[0]!).entry!.name, 'zh-CN'),
    ).toBe('完美森林猛虎');

    b1 = applySpectreOrCompanionSelection(b1, 'sg_rs', 'g_rs', null);
    expect(b1.skills[0]!.gems[0]!.skillMinion).toBeUndefined();
    expect(b1.config.rawInputs?.spectreIds).toBeUndefined();

    // Localization helpers never leak raw English tags or stat lines in zh-CN / zh-TW
    expect(localizeGemTag('projectile', 'zh-CN')).toBe('投射物');
    expect(localizeGemTag('lightning', 'zh-TW')).toBe('閃電');
    const supSample = getGemsForGame('poe1').find((g) => g.id === 'poe1_supportaddedlightningdamage')!;
    for (const loc of ['zh-CN', 'zh-TW'] as const) {
      for (const line of getLocalizedGemStatLines(supSample, loc)) {
        expect(line).toMatch(/[\u4e00-\u9fff]/);
      }
    }
  });
});

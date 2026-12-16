import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item, Poe2RunesDataset } from '@webpob/core';
import {
  createEmptyBuild,
  getTreeForGame,
  registerBaseItems,
  registerGemsData,
  registerPoe2RunesData,
  registerTreeData,
} from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { evaluatePoe2UnbakedSocketedRunes } from './poe2RuneRuntime.js';

const readData = (name: string) =>
  JSON.parse(
    fs.readFileSync(
      new URL(`../../../../apps/web/public/data/${name}.json`, import.meta.url),
      'utf8',
    ),
  );

const dataset = readData('poe2-runes') as Poe2RunesDataset;

const NEW_UNLOCK_TEXT =
  'Other Idols socketed in this item gain the benefits of their Bonded modifiers';
const LEGACY_UNLOCK_TEXT =
  'Idols socketed in this item gain the benefits of their Bonded modifiers';

const GLOBAL_UNLOCK_NODE_ID = 9992827;

beforeAll(() => {
  registerBaseItems(readData('poe2-bases'));
  registerGemsData('poe2', readData('poe2-gems'));
  registerPoe2RunesData(dataset);
  const tree = getTreeForGame('poe2');
  registerTreeData({
    ...tree,
    version: 'fox-idol-local-unlock-test',
    nodes: {
      ...tree.nodes,
      [GLOBAL_UNLOCK_NODE_ID]: {
        id: GLOBAL_UNLOCK_NODE_ID,
        name: { en: 'Wisdom of the Maji', zh: '众神之智' },
        kind: 'notable',
        x: 0,
        y: 0,
        adjacent: [],
        stats: ['Gain the benefits of Bonded modifiers on Runes and Idols'],
      },
    },
  });
});

function makeSparkBuild(body?: Item, globalUnlock = false): Build {
  const base = createEmptyBuild('poe2');
  return {
    ...base,
    level: 90,
    classId: 'sorceress',
    ascendancyId: 'None',
    tree: {
      ...base.tree,
      treeVersion: 'fox-idol-local-unlock-test',
      allocatedNodeIds: globalUnlock ? [GLOBAL_UNLOCK_NODE_ID] : [],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
    },
    items: body ? { [body.id]: body } : {},
    equipped: body ? { 'Body Armour': body.id } : {},
    skills: [
      {
        id: 'sg_spark',
        label: 'Spark',
        enabled: true,
        gems: [
          {
            instanceId: 'g_spark',
            gemId: 'poe2_spark',
            level: 20,
            quality: 0,
            enabled: true,
          },
        ],
      },
    ],
    mainSkillGroupId: 'sg_spark',
  };
}

function makeSyntheticBody(opts: {
  runes: string[];
  implicits?: string[];
  explicits?: string[];
  rawText?: string;
}): Item {
  return {
    id: 'test_body',
    name: 'Test Body',
    baseName: 'Rusted Cuirass',
    rarity: 'RARE',
    slotType: 'Body Armour',
    quality: 0,
    runes: opts.runes,
    implicits: opts.implicits ?? [],
    explicits: opts.explicits ?? [],
    ...(opts.rawText !== undefined ? { rawText: opts.rawText } : {}),
  };
}

describe('PoB2 #2827 Fox Idol local unlock self-exclusion', () => {
  it('excludes lone Fox Idol from unlocking its own Bonded +5% Skill Quality (unbaked & baked, new & legacy text)', () => {
    const unbakedBody = makeSyntheticBody({ runes: ['Fox Idol'] });
    const unbakedOut = calculateBuild(makeSparkBuild(unbakedBody, false));
    expect(unbakedOut.offence.mainSkillBaseQuality).toBe(0);
    expect(unbakedOut.offence.globalSkillQualityBonus ?? 0).toBe(0);
    expect(unbakedOut.offence.mainSkillQuality).toBe(0);

    for (const unlockLine of [NEW_UNLOCK_TEXT, LEGACY_UNLOCK_TEXT]) {
      const bakedBody = makeSyntheticBody({
        runes: ['Fox Idol'],
        implicits: [unlockLine, 'Bonded: +5% to Quality of all Skills'],
      });
      const bakedOut = calculateBuild(makeSparkBuild(bakedBody, false));
      expect(bakedOut.offence.mainSkillBaseQuality).toBe(0);
      expect(bakedOut.offence.globalSkillQualityBonus ?? 0).toBe(0);
      expect(bakedOut.offence.mainSkillQuality).toBe(0);

      const resolved = resolveItemEffectiveStats(bakedBody, 'poe2', { allowBonded: false });
      expect(resolved.globalImplicits).toContain('Bonded: +5% to Quality of all Skills');
      expect(resolved.globalImplicits).not.toContain('+5% to Quality of all Skills');
    }

    // Also verify legacy dataset wording in evaluatePoe2UnbakedSocketedRunes directly
    const foxEntry = dataset.runes?.['Fox Idol'] as
      | Record<string, { type?: string; lines?: string[]; bonded?: string[]; localMod?: boolean; isLocalBaked?: boolean }>
      | undefined;
    const legacyDataset: Poe2RunesDataset = {
      ...dataset,
      runes: {
        ...dataset.runes,
        'Fox Idol': {
          ...foxEntry,
          'body armour': {
            ...foxEntry?.['body armour'],
            lines: [LEGACY_UNLOCK_TEXT],
          },
        },
      },
    };
    for (const activeDataset of [dataset, legacyDataset]) {
      const evalRes = evaluatePoe2UnbakedSocketedRunes(
        [{ slot: 'Body Armour', item: unbakedBody }],
        'poe2',
        { datasetRunes: activeDataset, allowBonded: false },
      );
      const emitted = evalRes.addedStatLines.flatMap((g) => g.lines);
      expect(emitted).not.toContain('+5% to Quality of all Skills');
    }
  });

  it('unlocks Hawk Idol Bonded Cold Resistance locally while keeping Fox Idol own Quality and Lesser Body Rune Bonded Life locked', () => {
    const baseline = calculateBuild(makeSparkBuild(undefined, false));

    // 1. Unbaked Rune: path (matches PoB2 Item:UpdateRunes() with Fox Idol + Hawk Idol + Lesser Body Rune)
    const unbakedMixed = makeSyntheticBody({
      runes: ['Fox Idol', 'Hawk Idol', 'Lesser Body Rune'],
    });
    const unbakedOut = calculateBuild(makeSparkBuild(unbakedMixed, false));
    expect(unbakedOut.offence.mainSkillQuality).toBe(0);
    expect(unbakedOut.offence.globalSkillQualityBonus ?? 0).toBe(0);
    expect(unbakedOut.defence.coldResist - baseline.defence.coldResist).toBe(12);
    // Lesser Body Rune normal +30 Life applies (PoE 2 baseline 5% inc Life => +31/+32), NOT +50 (+30 + 20 Bonded)
    const bodyRuneOnly = calculateBuild(
      makeSparkBuild(makeSyntheticBody({ runes: ['Lesser Body Rune'] }), false),
    );
    expect(unbakedOut.defence.life).toBe(bodyRuneOnly.defence.life);
    expect(unbakedOut.defence.mana).toBe(bodyRuneOnly.defence.mana);

    // Direct unbaked evaluator verification (both new and legacy unlock text)
    const evalMixed = evaluatePoe2UnbakedSocketedRunes(
      [{ slot: 'Body Armour', item: unbakedMixed }],
      'poe2',
      { datasetRunes: dataset, allowBonded: false },
    );
    const emitted = evalMixed.addedStatLines.flatMap((g) => g.lines);
    expect(emitted).toContain('+12% to Cold Resistance');
    expect(emitted).toContain('+30 to maximum Life');
    expect(emitted).not.toContain('+5% to Quality of all Skills');
    expect(emitted).not.toContain('+20 to maximum Life');
    expect(emitted).not.toContain('+20 to maximum Mana');

    // 2. Baked implicits path (both new "Other Idols..." and legacy "Idols..." text)
    for (const unlockLine of [NEW_UNLOCK_TEXT, LEGACY_UNLOCK_TEXT]) {
      const bakedMixed = makeSyntheticBody({
        runes: ['Fox Idol', 'Hawk Idol', 'Lesser Body Rune'],
        implicits: [
          unlockLine,
          'Bonded: +5% to Quality of all Skills',
          '10% increased Deflection Rating',
          'Bonded: +12% to Cold Resistance',
          '+30 to maximum Life',
          'Bonded: +20 to maximum Life',
          'Bonded: +20 to maximum Mana',
        ],
      });
      const bakedOut = calculateBuild(makeSparkBuild(bakedMixed, false));
      expect(bakedOut.offence.mainSkillQuality).toBe(0);
      expect(bakedOut.offence.globalSkillQualityBonus ?? 0).toBe(0);
      expect(bakedOut.defence.coldResist - baseline.defence.coldResist).toBe(12);
      expect(bakedOut.defence.life).toBe(bodyRuneOnly.defence.life);
      expect(bakedOut.defence.mana).toBe(bodyRuneOnly.defence.mana);

      const resolved = resolveItemEffectiveStats(bakedMixed, 'poe2', { allowBonded: false });
      expect(resolved.globalImplicits).toContain('+12% to Cold Resistance');
      expect(resolved.globalImplicits).toContain('Bonded: +5% to Quality of all Skills');
      expect(resolved.globalImplicits).toContain('Bonded: +20 to maximum Life');
      expect(resolved.globalImplicits).toContain('Bonded: +20 to maximum Mana');
    }
  });

  it('unlocks Fox Idol own Bonded +5% Skill Quality when global Bonded unlock is active', () => {
    // 1. Unbaked lone Fox Idol with global unlock
    const unbakedLoneFox = makeSyntheticBody({ runes: ['Fox Idol'] });
    const unbakedGlobal = calculateBuild(makeSparkBuild(unbakedLoneFox, true));
    expect(unbakedGlobal.offence.mainSkillBaseQuality).toBe(0);
    expect(unbakedGlobal.offence.globalSkillQualityBonus).toBe(5);
    expect(unbakedGlobal.offence.mainSkillQuality).toBe(5);

    const evalGlobal = evaluatePoe2UnbakedSocketedRunes(
      [{ slot: 'Body Armour', item: unbakedLoneFox }],
      'poe2',
      { datasetRunes: dataset, allowBonded: true },
    );
    expect(evalGlobal.addedStatLines.flatMap((g) => g.lines)).toContain(
      '+5% to Quality of all Skills',
    );

    // 2. Baked lone Fox Idol with global unlock (both new and legacy unlock text)
    for (const unlockLine of [NEW_UNLOCK_TEXT, LEGACY_UNLOCK_TEXT]) {
      const bakedLoneFox = makeSyntheticBody({
        runes: ['Fox Idol'],
        implicits: [unlockLine, 'Bonded: +5% to Quality of all Skills'],
      });
      const bakedGlobal = calculateBuild(makeSparkBuild(bakedLoneFox, true));
      expect(bakedGlobal.offence.mainSkillBaseQuality).toBe(0);
      expect(bakedGlobal.offence.globalSkillQualityBonus).toBe(5);
      expect(bakedGlobal.offence.mainSkillQuality).toBe(5);
    }

    // 3. Mixed item under global unlock unlocks ALL three (Fox Idol + Hawk Idol + Lesser Body Rune)
    const baseline = calculateBuild(makeSparkBuild(undefined, true));
    const unbakedMixed = makeSyntheticBody({
      runes: ['Fox Idol', 'Hawk Idol', 'Lesser Body Rune'],
    });
    const mixedGlobal = calculateBuild(makeSparkBuild(unbakedMixed, true));
    expect(mixedGlobal.offence.mainSkillQuality).toBe(5);
    expect(mixedGlobal.defence.coldResist - baseline.defence.coldResist).toBe(12);
    expect(mixedGlobal.defence.life).toBeGreaterThan(
      calculateBuild(makeSparkBuild(makeSyntheticBody({ runes: ['Lesser Body Rune'] }), false))
        .defence.life,
    );
  });
});

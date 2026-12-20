import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item, Locale } from '@webpob/core';
import {
  createSamplePoe2Build, getClassDef, getRuleset, registerBaseItems,
  type CompactBaseItemsPayload,
} from '@webpob/data';
import { parseItemText } from '@webpob/codec';
import { localizeStatLine, normalizeStatLineToEn, normalizeStatLineToPoe2En } from '@webpob/i18n';
import { expandPerPlayerLevelMods } from '../calcSharedHelpers.js';
import { calculateBuild } from '../engine.js';
import { resolveItemEffectiveStats } from '../localItem.js';

const bases = JSON.parse(fs.readFileSync(
  new URL('../../../../apps/web/public/data/poe2-bases.json', import.meta.url), 'utf8',
)) as CompactBaseItemsPayload;

beforeAll(() => registerBaseItems(bases));

function gloves(
  baseName = 'Fists of Stone', quality = 20,
  implicits = bases.bases[baseName]!.i!.split(/\\n|\n/), explicits: string[] = [], headers: string[] = [],
): Item {
  const item = parseItemText([
    'Item Class: Gloves', 'Rarity: Rare', 'Synthetic Hand Wraps', baseName,
    '--------', `Quality: +${quality}%`, ...headers, '--------',
    `Implicits: ${implicits.length}`, ...implicits, ...explicits,
  ].join('\n'), undefined, 'poe2');
  expect(item).not.toBeNull();
  return item!;
}

function buildWith(item: Item, level: number): Build {
  const sample = createSamplePoe2Build();
  const cls = getClassDef('poe2', sample.classId);
  return {
    ...sample, level, ascendancyId: '', items: { [item.id]: item }, equipped: { Gloves: item.id },
    skills: [], mainSkillGroupId: '',
    tree: { ...sample.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [],
      masteryEffects: {}, socketedJewels: {} },
    // Isolate the item's defences from character base evasion and attribute scaling.
    config: { ...sample.config, customMods: [
      `-${getRuleset('poe2').baseEvasion} to Evasion Rating`,
      `-${cls.baseDex} to Dexterity`, `-${cls.baseInt} to Intelligence`,
    ].join('\n') },
  };
}

function expectDefences(item: Item, level: number, evasion: number, energyShield: number, ward = 0) {
  const resolved = resolveItemEffectiveStats(item, 'poe2', { playerLevel: level });
  expect(resolved.armourStats?.evasion ?? 0).toBe(evasion);
  expect(resolved.armourStats?.energyShield ?? 0).toBe(energyShield);
  expect(resolved.armourStats?.ward ?? 0).toBe(ward);
  expect(resolved.globalImplicits).toEqual([]);
  expect(resolved.globalExplicits).toEqual([]);
  const defence = calculateBuild(buildWith(item, level)).defence;
  expect(defence.evasion).toBe(evasion);
  expect(defence.energyShield).toBe(energyShield);
  expect(defence.ward ?? 0).toBe(ward);
}

describe('PoE 2 Hand Wraps per two player levels (PoB2 #2771)', () => {
  // Upstream 9ad086b4 spec/System/TestItemMods_spec.lua targets.
  it.each([[17, 30, 10], [20, 36, 12]])('Fists of Stone at level %i matches upstream', (level, eva, es) => {
    const item = gloves();
    expect(item.armourStats).toBeUndefined();
    expectDefences(item, level!, eva!, es!);
  });

  it('Runeforged Fists of Stone at level 17 matches upstream including Ward', () => {
    expectDefences(gloves('Runeforged Fists of Stone', 0), 17, 17, 8, 8);
  });

  it('floors the per-level bonus before flat additions, local increases and quality', () => {
    const item = gloves('Fists of Stone', 20, undefined,
      ['+7 to Evasion Rating', '50% increased Evasion and Energy Shield']);
    // round((7 + floor(3 * 17 / 2)) * 1.5 * 1.2) = 58; ES = round(8 * 1.5 * 1.2) = 14.
    expectDefences(item, 17, 58, 14);
  });

  it('resolves undefined precompute markers without a base armour array', () => {
    const item = gloves();
    delete item.localStatsPrecomputed;
    expectDefences(item, 17, 30, 10);
    item.slotType = 'Any';
    // The implicit alone identifies the local defences even without a slot hint.
    expect(resolveItemEffectiveStats(item, 'poe2', { playerLevel: 17 }).armourStats)
      .toMatchObject({ evasion: 30, energyShield: 10 });
  });

  it.each(['Has no Energy Shield', '没有能量护盾', '无能量护盾', '沒有能量護盾', '無能量護盾'])(
    '%s overrides per-level ES in raw and precomputed items', line => {
      expect(normalizeStatLineToEn(line)).toBe('Has no Energy Shield');
      expectDefences(gloves('Fists of Stone', 20, undefined, [line]), 17, 30, 0);
      expectDefences(gloves('Fists of Stone', 20, undefined, [line],
        ['Evasion: 30', 'Energy Shield: 10']), 17, 30, 0);
    },
  );

  const localized = [
    ['en', 'Has +2 to Evasion Rating per 2 player levels',
      'Has +1 to maximum Energy Shield per 2 player levels', 'Has +1 to maximum Runic Ward per 2 player levels'],
    ['zh-CN', '每有 2 级玩家等级，+2 闪避值', '每有 2 级玩家等级，+1 能量护盾上限', '每有 2 级玩家等级，+1 符文结界上限'],
    ['zh-TW', '每有 2 級玩家等級，+2 閃避值', '每有 2 級玩家等級，+1 能量護盾上限', '每有 2 級玩家等級，+1 符文結界上限'],
  ];
  it.each(localized)('normalizes and calculates %s implicits with and without tags', (_locale, ...lines) => {
    for (const prefix of ['', '{unscalable}']) {
      expectDefences(gloves('Runeforged Fists of Stone', 0, lines.map(line => prefix + line)), 17, 17, 8, 8);
    }
  });

  it.each(['zh-CN', 'zh-TW'] as Locale[])('displays per-level defences in %s and round trips for export', locale => {
    const displayed = locale === 'zh-CN'
      ? ['玩家每升 2 级，此物品的闪避值 +2', '玩家每升 2 级，此物品的能量护盾上限 +1', '玩家每升 2 级，此物品的符文结界上限 +1']
      : ['玩家每升 2 級，此物品的閃避值 +2', '玩家每升 2 級，此物品的能量護盾上限 +1', '玩家每升 2 級，此物品的符文結界上限 +1'];
    const legacyLines = localized[locale === 'zh-CN' ? 1 : 2]!;
    for (const [index, stat] of ['Evasion Rating', 'maximum Energy Shield', 'maximum Runic Ward'].entries()) {
      const amount = index === 0 ? 2 : 1;
      const en = `Has +${amount} to ${stat} per 2 player levels`;
      expect(localizeStatLine(en, locale, 'poe2')).toBe(displayed[index]);
      expect(normalizeStatLineToPoe2En(displayed[index]!, { item: true, target: 'export' }))
        .toBe(`{unscalable}${en}`);
      expect(normalizeStatLineToPoe2En(legacyLines[index + 1]!, { item: true, target: 'export' }))
        .toBe(`{unscalable}${en}`);
      expect(normalizeStatLineToPoe2En(`{unscalable}${en}`, { item: true, target: 'export' }))
        .toBe(`{unscalable}${en}`);
      expect(localizeStatLine(`Has +${amount} to ${stat} per player level`, locale, 'poe2'))
        .toMatch(/[一1]/);
    }
    const noEs = localizeStatLine('Has no Energy Shield', locale, 'poe2');
    expect(noEs).toBe(locale === 'zh-CN' ? '没有能量护盾' : '沒有能量護盾');
    expect(normalizeStatLineToEn(noEs)).toBe('Has no Energy Shield');
  });

  it.each(['per player level', 'per level'])('preserves legacy %s wording and one-level Chinese Ward', suffix => {
    expectDefences(gloves('Fists of Stone', 20, [
      `Has +3 to Evasion Rating ${suffix}`, `+1 to maximum Energy Shield ${suffix}`,
    ]), 17, 61, 20);
    for (const line of ['每有一级玩家等级，+1 符文结界上限', '每有一級玩家等級，+1 符文結界上限']) {
      expectDefences(gloves('Runeforged Fists of Stone', 0, [line]), 17, 0, 0, 17);
    }
  });

  it.each([
    ['每有一级玩家等级，+3 闪避值', '每有一级玩家等级，+1 能量护盾上限'],
    ['每有一級玩家等級，+3 閃避值', '每有一級玩家等級，+1 能量護盾上限'],
  ])('preserves legacy localized Evasion and ES: %s', (eva, es) => {
    expectDefences(gloves('Fists of Stone', 20, [eva, es]), 17, 61, 20);
  });

  it('supports generic level intervals without the player qualifier in Chinese', () => {
    for (const line of ['每有 3 级等级,+2 闪避值', '每有 3 級等級 +2 閃避值']) {
      expectDefences(gloves('Fists of Stone', 20, [line]), 17, 13, 0);
    }
  });

  it('consumes precomputed local implicits without counting saved headers twice', () => {
    const item = gloves('Fists of Stone', 20, undefined, [], ['Evasion: 30', 'Energy Shield: 10']);
    expect(item.localStatsPrecomputed).toBe(true);
    expectDefences(item, 17, 30, 10);
    // Headers remain authoritative even if character level differs from the original export.
    expectDefences(item, 20, 30, 10);
  });

  it.each([true, false])('backfills only omitted Ward, preserving authoritative Eva/ES (Ward header: %s)', wardHeader => {
    const item = gloves('Runeforged Fists of Stone', 20, undefined,
      ['+2 to maximum Runic Ward', '50% increased Runic Ward'],
      ['Evasion: 20', 'Energy Shield: 10', ...(wardHeader ? ['Runic Ward: 18'] : [])]);
    expect(item.localStatsPrecomputed).toBe(true);
    expectDefences(item, 17, 20, 10, 18);
  });

  it('expands floored integer flats once, stripping tags and retaining legacy wording support', () => {
    expect(expandPerPlayerLevelMods([
      '{unscalable}Has +3 to Evasion Rating per 2 player levels',
      '+1 to maximum Energy Shield per 2 player levels',
      'Has +1 to maximum Runic Ward per player level',
      'Has +1.5 to Armour per 2 player levels',
      'Has +1 to maximum Life per 2 player levels',
    ], 17)).toEqual(['+25 to Evasion Rating', '+8 to maximum Energy Shield',
      '+17 to maximum Runic Ward', '+12 to Armour', '+8 to maximum Life']);
    expect(normalizeStatLineToPoe2En('+3 to Runic Ward per Level', { item: true, target: 'export' }))
      .toBe('{unscalable}Has +3 to Runic Ward per player level');
  });
});

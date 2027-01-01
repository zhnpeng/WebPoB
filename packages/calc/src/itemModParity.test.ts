import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { expect, it } from 'vitest';
import type { GameId } from '@webpob/core';

// Keep the Node-only CLI outside the calc package's declaration build.
const modulePath = '../../../scripts/oracle-diff/src/itemModAudit.ts';
const { audit, roll } = await import(modulePath);
const file = new URL('../../../fixtures/oracle/item-mod-parse-baseline.json', import.meta.url);
const update = process.env.UPDATE_ITEM_MOD_PARITY === '1';

interface Coverage {
  entries: number;
  parsedEn: number;
  parsedLocalOrGlobal: number;
}
interface Baseline {
  game: GameId;
  catalog: {
    inputs: string;
    counts: Coverage & { parsedLocal: number; parsedGlobal: number };
    exceptions: number[];
    localIds: number[];
    unparsedLocalIds?: number[];
  };
  locales: {
    locale: 'zh-CN' | 'zh-TW';
    inputs: string;
    counts: Coverage & { paired: number; enHas_locEmpty: number; structMismatch: number; locOnly: number; bothEmpty: number };
    exceptions: Record<string, string>;
    emptyIds: number[];
  }[];
  upstream?: unknown;
}

// Restore the exact pre-repair inputs, including the old ambiguous translations.
// The old digest pins every other ordinal. Keep checking both sides of each old
// pair even during an explicit baseline update.
const previousTemplates = new Map<number, string[]>([
  [542, ['{0}% increased Charges used', '充能次数提高 {0}%']],
  [565, ['{0}% increased Critical Damage Bonus for Attack Damage', '攻击伤害的暴击伤害加成 {0}%', '增加{0}%攻擊傷害的暴擊傷害加成']],
  [1066, ['{0}% less Mana Recovery Rate', '魔力回复速度总降 {0}%', '降低{0}%魔力恢復速度。']],
  [1187, ['{0}% of Physical Damage Leeched as Life', '物理伤害的 {0}% 转化为生命偷取']],
  [1188, ['{0}% of Physical Damage Leeched as Mana', '物理伤害的 {0}% 转化为魔力偷取']],
  [1223, ['{0}% reduced Charges used', '充能次数降低 {0}%']],
  [1352, ['{0}% to Critical Strike Chance', '暴击几率提高 {0}%', '{0}% 暴擊率']],
  [3152, ['Remembrancing {0} songworthy deeds by the line of Uhtred', '纪念 {0} 件欧罗什世系值得传唱的事迹']],
  [3537, ['Your Critical Damage Bonus is {0}%', '你的暴击伤害加成为 {0}%']],
  [3751, ['{0}% increased Critical Damage Bonus for Attack Damage', '攻击伤害的暴击伤害加成 {0}%', '增加{0}%攻擊傷害的暴擊傷害加成']],
  [4108, ['{0}% of Physical Damage Leeched as Life', '物理伤害的 {0}% 转化为生命偷取']],
  [4109, ['{0}% of Physical Damage Leeched as Mana', '物理伤害的 {0}% 转化为魔力偷取']],
  [4331, ['+{0}% to Critical Strike Chance', '暴击几率提高 +{0}%', '+{0}% 暴擊率']],
  [4824, ['Your Critical Damage Bonus is {0}%', '你的暴击伤害加成为 {0}%']],
  [4898, ['Gain (5-8)% of Evasion Rating as extra Armour', '获得闪避值的 (5-8)% 作为额外护甲', '獲得閃避值的 (5-8)% 作為額外護甲']],
]);

type Scan = Baseline['locales'][number];
function checkSides(game: GameId, scan: Scan, prior: Scan) {
  const empty = new Set(prior.emptyIds);
  const where = game + ' ' + scan.locale;
  expect(scan.emptyIds.filter(id => !empty.has(id)), where + ' lost both parses').toEqual([]);
  for (const kind of ['enHas_locEmpty', 'locOnly']) {
    const lost = Object.keys(scan.exceptions).filter(id => scan.exceptions[id] === kind &&
      prior.exceptions[id] !== kind && !empty.has(Number(id)));
    expect(lost, where + ' newly ' + kind).toEqual([]);
  }
}

it('instantiates inclusive first rolls and leaves ordinary damage ranges intact', () => {
  expect(roll('{tags:physical}Adds (10-20) to (30-40) Physical Damage')).toBe('Adds 10 to 30 Physical Damage');
  expect(roll('(-1.8--1.2)% and (1.2-1.8)%')).toBe('-1.8% and 1.2%');
  expect(roll('Adds 1 to 25 Physical Damage')).toBe('Adds 1 to 25 Physical Damage');
});

function coverage(now: Coverage, old: Coverage) {
  expect(now.entries).toBe(old.entries);
  expect(now.parsedEn).toBeGreaterThanOrEqual(old.parsedEn);
  expect(now.parsedLocalOrGlobal).toBeGreaterThanOrEqual(old.parsedLocalOrGlobal);
}

it('ratchets both equipment catalogs, local scope and native template signatures', async () => {
  const baseline: Baseline[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  if (!update) expect(baseline.map(r => r.game)).toEqual(['poe1', 'poe2']);
  const current: Baseline[] = [];
  for (const game of ['poe1', 'poe2'] as const) {
    await setImmediate();
    const replay = new Map<string, Scan>();
    const row: Baseline = await audit(game, update, {
      previous: previousTemplates, report: (scan: Scan) => replay.set(scan.locale, scan),
    });
    const old = baseline.find(r => r.game === game);
    current.push(row);
    const { counts, localIds, exceptions } = row.catalog;
    expect(counts.parsedLocal + counts.parsedGlobal + exceptions.length).toBe(counts.entries);
    expect(localIds).toHaveLength(counts.parsedLocal);
    expect(row.locales.map(r => r.locale)).toEqual(['zh-CN', 'zh-TW']);
    if (update && !row.upstream) row.upstream = old?.upstream;
    if (!old && update) continue;
    if (!old) throw new Error('Missing equipment baseline for ' + game);
    coverage(counts, old.catalog.counts);
    expect(row.catalog.inputs).toBe(old.catalog.inputs);
    {
      // The original catalog had one local-only English line, in PoE 1.
      const allowedLocalOnly = old.catalog.unparsedLocalIds ?? (game === 'poe1' ? [16961] : []);
      expect(row.catalog.unparsedLocalIds!.filter(id => !allowedLocalOnly.includes(id)), game + ' lost English parse').toEqual([]);
      const allowed = new Set(old.catalog.exceptions);
      expect(exceptions.filter(id => !allowed.has(id)), game + ' newly unparsed lines').toEqual([]);
      const local = new Set(localIds);
      expect(old.catalog.localIds.filter(id => !local.has(id)), game + ' lost local scope').toEqual([]);
      const previouslyGlobal = new Set([...old.catalog.localIds, ...old.catalog.exceptions]);
      expect(localIds.filter(id => !previouslyGlobal.has(id)), game + ' global became local').toEqual([]);
    }
    for (const scan of row.locales) {
      await setImmediate();
      const prior = old.locales.find(r => r.locale === scan.locale)!;
      if (scan.inputs !== prior.inputs) {
        const shadow = replay.get(scan.locale)!;
        expect(shadow.inputs, 'unreviewed template changes').toBe(prior.inputs);
        checkSides(game, shadow, prior);
      }
      coverage(scan.counts, prior.counts);
      expect(scan.counts.paired).toBeGreaterThanOrEqual(prior.counts.paired);
      for (const key of ['enHas_locEmpty', 'structMismatch', 'locOnly', 'bothEmpty'] as const) {
        expect(scan.counts[key], game + ' ' + scan.locale + ' ' + key).toBeLessThanOrEqual(prior.counts[key]);
      }
      checkSides(game, scan, prior);
      expect(Object.keys(scan.exceptions).filter(id => !prior.exceptions[id]), game + ' ' + scan.locale).toEqual([]);
    }
  }
  // Write only after both full scans, keeping large ordinal lists compact.
  if (update) writeFileSync(file, JSON.stringify(current, null, 2)
    .replace(/\[\s*\d+(?:,\s*\d+)*\s*\]/g, ids => JSON.stringify(JSON.parse(ids))) + '\n');
}, 45_000);

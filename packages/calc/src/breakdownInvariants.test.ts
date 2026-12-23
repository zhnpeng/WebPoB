import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { importBuildFromCode, xmlToBuild } from '@webpob/codec';
import type { Build, StatBreakdownRow } from '@webpob/core';
import { calculateBuild } from './index.js';
import { registerOracleData, rootDir, snapshots } from './oracleTestFixtures.js';

const allowedTypes = ['BASE', 'INC', 'MORE', 'OVERRIDE', 'FLAG'];

// These totals display a staged result or a chance, count, or delta rather than a
// scaled base. Their source buckets are still checked where they represent INC/MORE.
const stagedTotals = new Set([
  'Fire Resistance (%)', 'Cold Resistance (%)', 'Lightning Resistance (%)', 'Chaos Resistance (%)',
  'Maximum Fire Resistance (%)', 'Maximum Cold Resistance (%)', 'Maximum Lightning Resistance (%)', 'Maximum Chaos Resistance (%)',
  'Physical Max Hit', 'Fire Max Hit', 'Cold Max Hit', 'Lightning Max Hit', 'Chaos Max Hit',
  'Attack Block Chance (%)', 'Spell Block Chance (%)', 'Spell Suppression Chance (%)',
  'Critical Strike Chance', 'Critical Strike Multiplier', 'Conversion & Gain as Extra',
  'Enemy Damage Taken', 'Double Damage Chance', 'Omniscience', 'ES Leech Rate',
]);

function checkBuild(build: Build) {
  const out = calculateBuild(build);
  expect(out.breakdowns.some((row) => row.category === 'defence')).toBe(true);
  for (const row of out.breakdowns) {
    const check = (field: string) => `${row.label} — ${field}`;
    for (const field of ['base', 'incPct', 'moreMultiplier', 'total'] as const) {
      expect(Number.isFinite(row[field]), check(field)).toBe(true);
    }
    let inc = 0;
    let more = 1;
    let incSources = 0;
    let moreSources = 0;
    for (const source of row.sources) {
      expect(source.source.trim(), check('source label')).not.toBe('');
      expect(allowedTypes, check(source.source)).toContain(source.type);
      if (typeof source.value === 'number') {
        expect(Number.isFinite(source.value), check(source.source)).toBe(true);
        if (source.type === 'INC') {
          inc += source.value;
          incSources++;
        }
        if (source.type === 'MORE') {
          more *= 1 + source.value / 100;
          moreSources++;
        }
      } else {
        // The drawer uses strings for compound values such as a damage range,
        // a flat time, or the two parts of a reload cycle.
        expect(source.value, check(source.source)).toMatch(/\d/);
        expect(source.value, check(source.source)).not.toMatch(/\b(?:NaN|Infinity|undefined)\b/);
      }
    }
    const hasOverride = row.sources.some((source) => source.type === 'OVERRIDE');
    const isSpeed = row.label === 'Attack Speed' || row.label === 'Cast Speed';
    if (isSpeed) checkSpeed(row, out.offence.speed);

    // Recovery speed, hit confirmation and Action Speed have grouped MORE rows.
    // Double damage displays the expected damage multiplier calculated from chances.
    if (!hasOverride || (isSpeed && row.total > 0)) {
      expect(Math.abs(inc - row.incPct), check('INC sum')).toBeLessThanOrEqual(0.050001 * (incSources + 1));
      if (row.label !== 'Double Damage Chance') {
        expect(Math.abs(more - row.moreMultiplier), check('MORE product')).toBeLessThanOrEqual(
          0.005001 + 0.000501 * moreSources * Math.abs(more),
        );
      }
    }
    if (!isSpeed && !hasOverride && !stagedTotals.has(row.label)) {
      const adjustments = row.sources.filter((source) => source.type === 'FLAG' &&
        /^(?:Life After Conversion|(?:Evasion|Armour|Energy Shield) After Equipment Modifiers|Energy Shield Regeneration Overflow and Recovery)/.test(source.source));
      expect(adjustments.length).toBeLessThanOrEqual(1);
      const adjustment = adjustments.length ? Number(adjustments[0]!.value) : 0;
      const calculated = row.base * Math.max(0, 1 + row.incPct / 100) * row.moreMultiplier + adjustment;
      const roundingAllowance = 0.5 + Math.abs(row.base) *
        (0.0005 * Math.abs(row.moreMultiplier) + 0.005 * Math.abs(1 + row.incPct / 100));
      expect(Math.abs(calculated - row.total), check('displayed total')).toBeLessThanOrEqual(roundingAllowance + 1e-6);
    }
  }
}

function checkSpeed(row: StatBreakdownRow, speed: number) {
  expect(row.total).toBe(speed);
  const contributors = row.sources.filter((source) => /\((?:Totem )?Action Speed\)$/.test(source.source));
  expect(contributors.every((source) => source.type === 'FLAG')).toBe(true);
  const actionTotals = row.sources.filter((source) => /^(?:Totem )?Action Speed Total$/.test(source.source));
  expect(actionTotals.length).toBeLessThanOrEqual(1);
  expect(actionTotals.every((source) => source.type === 'MORE')).toBe(true);

  const replacement = row.sources.find((source) => source.source.startsWith('Trigger Rate: '));
  if (replacement) {
    expect(replacement.type).toBe('OVERRIDE');
    expect(Number.parseFloat(String(replacement.value))).toBe(speed);
    expect(row.base).toBe(speed);
    return;
  }
  if (speed === 0 && row.base === 0) {
    expect(row.sources.some((source) => source.type === 'OVERRIDE')).toBe(true);
    return;
  }

  const inc = Math.max(0.05, 1 + row.incPct / 100);
  const estimated = row.base * inc * row.moreMultiplier;
  const cap = row.sources.find((source) => source.source === 'Cooldown Cap');
  const capped = cap ? Math.min(estimated, Number.parseFloat(String(cap.value))) : estimated;
  const reload = row.sources.find((source) => source.source === 'Crossbow Reload Cycle' && source.type === 'FLAG');
  const cycle = reload && String(reload.value).match(/^\+([\d.]+)s \/ ([\d.]+)$/);
  if (reload) expect(cycle).toBeTruthy();
  const calculated = cycle ? 1 / (1 / capped + Number(cycle[1]) / Number(cycle[2])) : capped;
  const displayRounding = 0.005 * (1 + inc * row.moreMultiplier + row.base * inc)
    + 0.0005 * row.base * row.moreMultiplier;
  expect(Math.abs(speed - calculated), row.label).toBeLessThanOrEqual(displayRounding + 1e-6);
}

describe('Breakdown invariants', () => {
  beforeAll(registerOracleData);

  it('loads the complete Oracle corpus', () => {
    expect(snapshots.length).toBeGreaterThanOrEqual(389);
  });

  it.each(snapshots)('$id', (snapshot) => checkBuild(xmlToBuild(snapshot.xml)));

  for (const game of ['poe1', 'poe2'] as const) {
    const { builds } = JSON.parse(fs.readFileSync(path.join(rootDir, `fixtures/ninja/${game}-builds.json`), 'utf8')) as {
      builds: Array<{ id: string; pobCode: string }>;
    };
    it.each(builds.slice(0, 3))(`${game} ninja $id`, ({ pobCode }) => {
      checkBuild(importBuildFromCode(pobCode).build);
    });
  }
});

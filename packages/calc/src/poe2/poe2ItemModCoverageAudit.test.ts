import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Build } from '@webpob/core';
import { createSamplePoe2Build } from '@webpob/data';
import { runCalcSetup } from '../calcSetup.js';
import { collectBuildModCoverage } from '../calcCoverage.js';
import { parseModLine } from '../modParser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../..');

function rollRanges(line: string): string {
  return line
    .replace(/\((-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\)/g, '$1')
    .replace(/\(-?\d+(?:\.\d+)?\s+to\s+-?\d+(?:\.\d+)?\)/g, '10');
}

function toTemplate(line: string): string {
  return line.replace(/[+-]?\d+(?:\.\d+)?/g, '#');
}

describe('PoE 2 1.0 Item/Unique/Rune/ModCache Coverage Audit & calcCoverage Parity', () => {
  it('locks >= 84% coverage on shipped poe2-uniques.json, >= 81% on poe2-item-mods.json, and >= 84% on poe2-runes.json', () => {
    const uniques = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'apps/web/public/data/poe2-uniques.json'), 'utf8'),
    ) as { uniques: Array<{ i?: string[]; e?: string[] }> };
    const uniqueLines = new Set<string>();
    for (const u of uniques.uniques) {
      for (const line of [...(u.i ?? []), ...(u.e ?? [])]) {
        if (typeof line === 'string' && line.trim()) uniqueLines.add(rollRanges(line.trim()));
      }
    }
    let uniqueMatched = 0;
    for (const line of uniqueLines) {
      if (parseModLine(line, 'Unique', { game: 'poe2', allowBonded: true }).length > 0) uniqueMatched++;
    }
    expect(uniqueMatched / uniqueLines.size).toBeGreaterThanOrEqual(0.84);

    const itemMods = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'apps/web/public/data/poe2-item-mods.json'), 'utf8'),
    ) as { mods: Array<{ s?: string[] }> };
    const affixTemplates = new Map<string, string>();
    for (const mod of itemMods.mods) {
      for (const raw of mod.s ?? []) {
        if (typeof raw !== 'string') continue;
        for (const part of raw.split(/\r?\n/)) {
          const rolled = rollRanges(part.trim());
          if (rolled) affixTemplates.set(toTemplate(rolled), rolled);
        }
      }
    }
    let affixMatched = 0;
    for (const sample of affixTemplates.values()) {
      const inner = sample.replace(/^(?:Small|Notable) Passive Skills in Radius also grant\s+/i, '');
      if (parseModLine(inner, 'Affix', { game: 'poe2', allowBonded: true }).length > 0) affixMatched++;
    }
    expect(affixMatched / affixTemplates.size).toBeGreaterThanOrEqual(0.81);

    const runes = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'apps/web/public/data/poe2-runes.json'), 'utf8'),
    ) as { runes: Record<string, Record<string, { lines?: string[]; bonded?: string[] }>> };
    const runeLines = new Set<string>();
    for (const slotMap of Object.values(runes.runes)) {
      for (const def of Object.values(slotMap)) {
        for (const line of [...(def.lines ?? []), ...(def.bonded ?? [])]) {
          if (typeof line === 'string' && line.trim()) runeLines.add(line.trim());
        }
      }
    }
    let runeMatched = 0;
    for (const line of runeLines) {
      if (parseModLine(line, 'Rune', { game: 'poe2', allowBonded: true }).length > 0) runeMatched++;
    }
    expect(runeMatched / runeLines.size).toBeGreaterThanOrEqual(0.84);
  });

  it('locks >= 95% clean template coverage on upstream PoB2 ModCache.lua when cached locally', () => {
    const modCachePath = path.join(repoRoot, '.cache/upstream-pob2/src/Data/ModCache.lua');
    if (!fs.existsSync(modCachePath)) return;

    const rawLua = fs.readFileSync(modCachePath, 'utf8');
    const cleanTemplates = new Map<string, string>();
    for (const line of rawLua.split('\n')) {
      const m = line.match(/^c\["((?:[^"\\]|\\.)*)"\]=\{\{(.+)\},nil\}$/);
      if (!m) continue;
      const key = m[1]!.replace(/\\"/g, '"').replace(/\\n/g, '\n');
      if (!key.trim() || key.includes('\n') || /\(\d/.test(key)) continue;
      const tmpl = toTemplate(key);
      if (!cleanTemplates.has(tmpl)) cleanTemplates.set(tmpl, key);
    }
    expect(cleanTemplates.size).toBeGreaterThan(2500);

    let matched = 0;
    for (const sample of cleanTemplates.values()) {
      if (parseModLine(sample, 'ModCache', { game: 'poe2', allowBonded: true }).length > 0) matched++;
    }
    expect(matched / cleanTemplates.size).toBeGreaterThanOrEqual(0.95);
  });

  it('aligns calcCoverage with playerLevel local stats, inactive Charms, hand-slot gating, wrapped 2-line joins, Idol Bonded isolation & non-local transforms', () => {
    const base = createSamplePoe2Build();
    const build: Build = {
      ...base,
      level: 80,
      activeFlaskSlots: { ...(base.activeFlaskSlots ?? {}), 'Charm 1': false },
      items: {
        ...base.items,
        'audit-armour': {
          id: 'audit-armour',
          name: 'Audit Plate',
          baseName: 'Steel Plate',
          rarity: 'RARE',
          slotType: 'Body Armour',
          quality: 0,
          localStatsPrecomputed: false,
          armourStats: { armour: 200 },
          runes: ['Fox Idol', 'Body Rune'],
          implicits: [],
          explicits: [
            'Has +2 to Armour per player level',
            'Other Idols socketed in this item gain the benefits of their Bonded modifiers',
            'Bonded: +20 to maximum Life',
            "Prevent +5% of Damage from Deflected Hits if you've",
            'Deflected no Hits Recently',
          ],
        },
        'audit-main': {
          id: 'audit-main',
          name: 'Audit Blade',
          baseName: 'Expert Broadsword',
          rarity: 'UNIQUE',
          slotType: 'Weapon 1',
          quality: 0,
          localStatsPrecomputed: false,
          weaponStats: {
            weaponType: 'Sword',
            twoHanded: false,
            physicalMin: 20,
            physicalMax: 40,
            attacksPerSecond: 1.5,
            critChance: 5,
          },
          implicits: [],
          explicits: [
            '+20% to Fire Resistance while in your Main Hand',
            'Engage applies Parried on Hit while in your Off-Hand',
          ],
        },
        'audit-charm': {
          id: 'audit-charm',
          name: 'Inactive Charm',
          baseName: 'Thawing Charm',
          rarity: 'MAGIC',
          slotType: 'Charm 1',
          quality: 0,
          implicits: [],
          explicits: ['Unrecognized charm placeholder effect'],
        },
        'audit-belt': {
          id: 'audit-belt',
          name: 'Darkness Enthroned',
          baseName: 'Fine Belt',
          rarity: 'UNIQUE',
          slotType: 'Belt',
          quality: 0,
          localStatsPrecomputed: false,
          runes: ['Desert Rune'],
          implicits: ['Has 2 Charm Slots'],
          explicits: [
            '75% increased effect of Socketed Augment Items',
            'This item gains bonuses from Socketed Items as though it was a Helmet',
            '+14% to Fire Resistance',
          ],
        },
      },
      equipped: {
        ...base.equipped,
        'Body Armour': 'audit-armour',
        'Weapon 1': 'audit-main',
        'Charm 1': 'audit-charm',
        Belt: 'audit-belt',
      },
    };

    const setup = runCalcSetup(build);
    const coverage = collectBuildModCoverage(build, setup);
    const entries = coverage.details!.entries;

    // 1. PoE 2 per-level local armour stat resolved locally with build.level
    expect(
      entries.find(
        (e) =>
          e.sourceId.includes(':audit-armour') &&
          e.original === 'Has +2 to Armour per player level',
      ),
    ).toMatchObject({ status: 'local' });

    // 2. Inactive Charm lines are gated inactive (charm-off) and excluded from unparsedMods
    expect(
      entries.find(
        (e) =>
          e.sourceId.includes(':audit-charm') &&
          e.original === 'Unrecognized charm placeholder effect',
      ),
    ).toMatchObject({ status: 'inactive', reason: 'charm-off' });
    expect(coverage.unparsedMods.some((u) => u.text === 'Unrecognized charm placeholder effect')).toBe(false);

    // 3. Hand-slot stripping & wrong-hand gating
    expect(
      entries.find(
        (e) =>
          e.sourceId.includes(':audit-main') &&
          e.original === 'Engage applies Parried on Hit while in your Off-Hand',
      ),
    ).toMatchObject({ status: 'inactive', reason: 'wrong-hand-slot' });
    expect(
      entries.find(
        (e) =>
          e.sourceId.includes(':audit-main') &&
          e.original === '+20% to Fire Resistance while in your Main Hand',
      ),
    ).toMatchObject({ status: 'recognized', parserStatus: 'matched' });

    // 4. 2-line wrapped continuation joined cleanly without unparsed false positives
    expect(
      coverage.unparsedMods.some(
        (u) =>
          u.text.includes("if you've") || u.text.includes('Deflected no Hits Recently'),
      ),
    ).toBe(false);

    // 5. Non-Idol Bonded line on Fox Idol Body Armour stays inactive (bonded-locked) on non-Shaman
    expect(
      entries.find(
        (e) =>
          e.sourceId.includes(':audit-armour') &&
          e.original === 'Bonded: +20 to maximum Life',
      ),
    ).toMatchObject({ status: 'inactive', reason: 'bonded-locked' });

    // 6. Transformed global line on Darkness Enthroned (+14% -> +24% Fire Resistance) is NOT falsely marked `local`
    const originalFireEntry = entries.find(
      (e) => e.sourceId.includes(':audit-belt') && e.original === '+14% to Fire Resistance',
    );
    expect(originalFireEntry?.status).not.toBe('local');
  });
});

import { beforeAll, expect, it } from 'vitest';
import type { Build, Item } from '@webpob/core';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { runCalcSetup } from './calcSetup.js';
import { runCalcDefence } from './calcDefence.js';
import { prepareTriggerActivation } from './calcOffence.js';
import { calculateBuild } from './engine.js';
import { registerOracleData } from './oracleTestFixtures.js';
import { localizedCases, locales, pasteBuild, registerLocalizedItems } from './localizedOracleFixtures.js';

beforeAll(registerOracleData);
beforeAll(registerLocalizedItems);

function itemContract(item: Item) {
  return {
    baseName: item.baseName, rarity: item.rarity, quality: item.quality,
    unique: item.rarity === 'UNIQUE' ? item.name : undefined,
    implicits: item.implicits, explicits: item.explicits, mods: item.modLines,
    grants: item.grantedSkills,
  };
}

// Rare names are user text. Compare their actual source locations and IDs using
// the paired clipboard names, without filtering numerical fields or source rows.
function compareSources(value: unknown, names: Map<string, string>, key = ''): unknown {
  if (Array.isArray(value)) return value.map(v => compareSources(v, names));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, compareSources(v, names, k)]));
  }
  if (typeof value !== 'string' || (key !== 'source' && key !== 'sourceId')) return value;
  let text = value;
  for (const [name, en] of names) text = text.replaceAll(name, key === 'sourceId' ? en.toLowerCase() : en);
  return text;
}

function replay(build: Build, reference: Build) {
  const names = new Map<string, string>();
  expect(build.equipped).toEqual(reference.equipped);
  expect(build.tree.socketedJewels).toEqual(reference.tree.socketedJewels);
  expect(Object.keys(build.items)).toEqual(Object.keys(reference.items));
  for (const [id, item] of Object.entries(build.items)) {
    const control = reference.items[id]!;
    expect(itemContract(item), id).toEqual(itemContract(control));
    if (item.name !== control.name) names.set(item.name, control.name);
  }

  const setup = runCalcSetup(build);
  const activation = prepareTriggerActivation(build, setup, runCalcDefence(build, setup));
  expect(Object.keys(activation.byKey).length).toBeGreaterThan(0);
  const output = calculateBuild(build);
  expect(output.defence.mitigationBreakdown!.multiHitSteps!.length).toBeGreaterThan(0);

  // PoB XML can serialize custom lines in English. Check the exact source text
  // first, then use its paired canonical form for cross-language comparison.
  const custom = output.coverage!.details!.entries.filter(e => e.category === 'custom');
  expect(custom.map(e => e.original)).toEqual(build.config.customMods!.split('\n'));
  for (const line of custom) line.original = line.canonical;
  return {
    output: compareSources(output, names),
    activation,
    groups: build.skills.map(g => [g.id, g.enabled, g.weaponSets, g.gems.map(i => [i.gemId, i.enabled])]),
    main: build.mainSkillGroupId,
  };
}

for (const entry of localizedCases) {
  const variants = entry.sample.locales.en.amuletInstead ? ['default', 'amulet'] : ['default'];
  if (entry.id.endsWith('_rotation_parry')) variants.push('swap');
  if (entry.id.endsWith('_storm_caster_wand')) variants.push('discharge');
  for (const variant of variants) {
    it(entry.id + ' / ' + variant + ' preserves all calculations and events across language and XML', () => {
      const make = (lang: typeof locales[number]) => {
        const build = pasteBuild(entry, lang, variant === 'amulet');
        if (variant === 'swap') build.activeWeaponSet = 2;
        if (variant === 'discharge') build.mainSkillGroupId = build.skills[1]!.id;
        return build;
      };
      const reference = make('en');
      const expected = replay(reference, reference);
      for (const lang of locales) {
        const build = make(lang);
        const before = replay(build, reference);
        expect(before, lang).toEqual(expected);
        const restored = xmlToBuild(buildToPobXml(build));
        expect(replay(restored, reference), lang + ' first XML import').toEqual(before);
        expect(replay(xmlToBuild(buildToPobXml(restored)), reference), lang + ' second XML import').toEqual(before);
      }
    });
  }
}

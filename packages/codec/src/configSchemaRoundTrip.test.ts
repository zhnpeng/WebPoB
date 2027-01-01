import { describe, expect, it } from 'vitest';
import { CONFIG_FIELDS } from '@webpob/core';
import { xmlToBuild, buildToPobXml } from './pobCode.js';

function parse(inputs: string, game = 'poe2', version = '1_0') {
  const root = game === 'poe2' ? 'PathOfBuilding2' : 'PathOfBuilding';
  return xmlToBuild(`<${root}><Build className="Witch"/><Tree><Spec treeVersion="${version}" nodes=""/></Tree>
    <Config activeConfigSet="2"><ConfigSet id="1"><Input name="overrideBloodCharges" number="4"/></ConfigSet>
    <ConfigSet id="2"><Input name="overrideSpiritCharges" number="2"/>
      <Input name="externalInput" string="unrelated"/>${inputs}</ConfigSet></Config></${root}>`);
}

describe.each(['poe1', 'poe2'] as const)('%s blood charge overrides', game => {
  it.each([undefined, 0, 3, 9])('preserves %s through repeated XML export and import', n => {
    const build = parse(n === undefined ? '' : `<Input name="overrideBloodCharges" number="${n}"/>`, game);
    expect(build.config.rawInputs?.overrideBloodCharges).toBe(n);
    const xml = buildToPobXml(build);
    expect(xml.match(/name="overrideBloodCharges"/g) ?? []).toHaveLength(n === undefined ? 0 : 1);
    const restored = xmlToBuild(xml);
    expect(restored.config.rawInputs?.overrideBloodCharges).toBe(n);
    expect(restored.config.rawInputs).toMatchObject({ overrideSpiritCharges: 2, externalInput: 'unrelated' });
    expect(xmlToBuild(buildToPobXml(restored)).config).toEqual(restored.config);
  });

  it('keeps the stored value while disabled, then re-enables it', () => {
    const build = parse('<Input name="multiplierBloodCharges" number="3"/><Input name="useBloodCharges" boolean="false"/>', game);
    const xml = buildToPobXml(build);
    expect(xml).not.toContain('name="multiplierBloodCharges"');
    const cfg = xmlToBuild(xml).config;
    const spec = CONFIG_FIELDS[game].bloodCharges;
    expect(spec.resolve(cfg, { maxOverride: 7 }).value).toBe(0);
    expect(spec.storedValue(cfg)).toBe(3);
    cfg.rawInputs!.useBloodCharges = true;
    expect(spec.resolve(cfg, { maxOverride: 7 }).value).toBe(3);
  });

  it.each([0, 3, 9])('copies a disabled override of %i across games without applying the target cap', value => {
    const source = parse(`<Input name="multiplierBloodCharges" number="${value}"/><Input name="useBloodCharges" boolean="false"/>`, game);
    const target = parse('', game === 'poe1' ? 'poe2' : 'poe1');
    target.config = source.config;
    const copied = xmlToBuild(buildToPobXml(target));
    expect(copied.game).toBe(target.game);
    expect(copied.config.rawInputs).toMatchObject({
      overrideBloodCharges: value, useBloodCharges: false, externalInput: 'unrelated',
    });
    expect(CONFIG_FIELDS[target.game].bloodCharges.resolve(copied.config, { maxOverride: 7 }).value).toBe(0);
  });
});

it('passes through foreign fields while removing only tree-disabled fields', () => {
  const inputs = '<Input name="multiplierFesteringWoundStack" number="24"/><Input name="configUnholyResonanceCount" number="75"/>';
  const first = parse(inputs, 'poe1', '3_27');
  expect(xmlToBuild(buildToPobXml(first)).config.rawInputs).toMatchObject({
    multiplierFesteringWoundStack: 24, configUnholyResonanceCount: 50,
  });
  const old = parse(inputs, 'poe2', '0_5');
  const xml = buildToPobXml(old);
  expect(xml).not.toContain('FesteringWound');
  expect(xmlToBuild(xml).config.rawInputs?.configUnholyResonanceCount).toBe(75);
});

it('promotes typed and raw values together without clipping imported counts to UI hints', () => {
  const build = parse('');
  build.config.rawInputs = {
    ...build.config.rawInputs, multiplierWitheredStackCount: 4.8, witheredStacksFromYou: 0,
    multiplierRage: 0, rageCount: 6, multiplierComboCount: 4, multiplierComboConsumed: 1, multiplierComboStacks: 0,
    multiplierEnemyPiercedCount: 7, multiplierLifeSpentRecently: 200000, multiplierEnemyFrozenPast8s: 70,
    demonFormStacks: 120, multiplierSacrificialFlame: 0, '__pobPlaceholder:demonFormStacks': 17,
    '__pobPlaceholder:multiplierSacrificialFlame': 6,
  };
  const xml = buildToPobXml(build);
  expect(xml).not.toMatch(/name="(?:rageCount|multiplierComboCount|multiplierEnemyPiercedCount)"/);
  const cfg = xmlToBuild(xml).config;
  expect(cfg).toMatchObject({ rage: 0, witheredStacks: 5, witheredStacksFromYou: 0 });
  expect(cfg.rawInputs).toMatchObject({
    multiplierCombo: 4, multiplierComboConsumed: 1, multiplierComboStacks: 0, skillPierceCount: 7,
    multiplierLifeSpentRecently: 200000, multiplierEnemyFrozenPast8s: 70, demonFormStacks: 120,
    multiplierSacrificialFlame: 0, '__pobPlaceholder:demonFormStacks': 17, '__pobPlaceholder:multiplierSacrificialFlame': 6,
  });
  expect(cfg.rawInputs).not.toHaveProperty('multiplierRage');
  expect(cfg.rawInputs).not.toHaveProperty('multiplierWitheredStackCount');
});

it.each([0, 3, 12])('round-trips case-sensitive PoE 1 skill inputs with count %i', count => {
  const numbers = ['inventionMineTrapPlacedDuration', 'MomentumSwiftnessStacks', 'steelWards', 'multiplierCritRecently', 'aspectOfTheSpiderWebStacks', 'sacrificedRageCount', 'voltaxicBurstSpellsQueued'];
  const flags = ['bloodSacramentReservationEHP', 'Disgorged', 'conditionEnemyInFrostGlobe', 'enemyHitMistyReflection', 'conditionEnemyMaimed'];
  const inputs = Object.fromEntries([
    ...numbers.map(key => [key, count]),
    ...flags.map(key => [key, count > 0]),
  ]);
  const xml = Object.entries(inputs).map(([key, value]) =>
    `<Input name="${key}" ${typeof value}="${value}"/>`).join('');
  const build = structuredClone(parse(xml, 'poe1', '3_30'));
  expect(build.config.rawInputs).toMatchObject(inputs);
  const saved = buildToPobXml(build);
  for (const key of Object.keys(inputs)) expect(saved.split(`name="${key}"`)).toHaveLength(2);
  expect(xmlToBuild(saved).config.rawInputs).toMatchObject(inputs);
});

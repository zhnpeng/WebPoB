import { describe, expect, it } from 'vitest';
import {
  CONFIG_NUMERIC_FIELDS, CONFIG_FIELDS, getOwnedRawConfigKeys, getConfigNumericFieldsForContext,
  derivePoe2TrinityStacksFromRaw,
  FESTERING_WOUNDS_CONFIG_SPEC as wounds,
  POE1_BLOOD_CHARGES_CONFIG_SPEC as blood,
  POE1_TRINITY_RESONANCE_CONFIG_SPEC as trinity1,
  POE2_TRINITY_RESONANCE_CONFIG_SPEC as trinity2,
} from './configSchema.js';
import type { BuildConfig } from './types.js';

const base: BuildConfig = {
  enemyLevel: 84, enemyIsBoss: 'None', enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0,
  enemyChaosResist: 0, enemyArmour: 0, enemyEvasion: 0, enemyShocked: false, shockValue: 0, enemyChilled: false,
  usePowerCharges: false, powerCharges: 0, useFrenzyCharges: false, frenzyCharges: 0,
  useEnduranceCharges: false, enduranceCharges: 0, onslaught: false, customMods: '',
};

it('distinguishes inherited companion counts from zero and caps enemy and actor stack inputs', () => {
  const { nearbyNonGolemMinion, raisedSpider, spectralWolfCount, otherworldlyPressure } = CONFIG_FIELDS.poe1;
  expect(nearbyNonGolemMinion.resolve({}).state).toBe('absent');
  expect(nearbyNonGolemMinion.resolve({ rawInputs: { carrionGolemNearbyMinion: 0 } }).state).toBe('explicit_zero');
  for (const [spec, limit] of [[nearbyNonGolemMinion, 10], [otherworldlyPressure, 50],
    [CONFIG_FIELDS.poe2.locustStacks, 50]] as const) {
    for (const n of [0, 1, limit, limit + 1]) {
      expect(spec.resolve({ rawInputs: { [spec.canonicalRawKey]: n } }).value).toBe(Math.min(n, limit));
    }
  }
  expect(raisedSpider.parseValue(22, 21)).toBe(21);
  expect(spectralWolfCount.parseValue(11, 8)).toBe(8);
});

describe.each(CONFIG_NUMERIC_FIELDS)('$id numeric contract', spec => {
  it('rejects coercions and clamps finite integers', () => {
    for (const raw of [true, false, null, undefined, NaN, Infinity, -Infinity, '', ' ', '3x', 'Infinity', [], [2], {}]) {
      expect(spec.parseValue(raw)).toBeUndefined();
    }
    expect(spec.parseValue(' 3.9 ')).toBe(Math[spec.rounding ?? 'trunc'](3.9));
    expect(spec.parseValue(-7)).toBe(spec.min);
    expect(spec.parseValue(999)).toBe(Math.min(999, spec.storageMax));
    expect(spec.resolve(undefined)).toEqual({ state: 'absent', value: spec.defaultValue });
    const cfg = { rawInputs: { [spec.canonicalRawKey]: false } };
    expect(spec.resolve(cfg)).toMatchObject({ state: 'invalid', value: spec.defaultValue });
    expect(spec.serializeXmlValue(cfg)).toBeUndefined();
  });

  it('keeps unsupported games out of edits and exports', () => {
    const context = { game: spec.game === 'poe1' ? 'poe2' as const : 'poe1' as const };
    const cfg = { ...base, rawInputs: { [spec.canonicalRawKey]: 4 } };
    expect(spec.isSupported(context)).toBe(false);
    expect(spec.resolve(cfg, context).state).toBe('unsupported');
    expect(spec.serializeXmlValue(cfg, context)).toBeUndefined();
    expect(spec.writeEdit(cfg, 4, context)).toEqual({});
  });

  it('round-trips numeric XML inputs through the canonical key and preserves unrelated inputs', () => {
    for (const key of spec.rawAliases) {
      const cfg = { ...base, rawInputs: Object.freeze({ [key]: '4.7', other: true }) };
      const input = spec.serializeXmlValue(cfg)!;
      const expected = Math[spec.rounding ?? 'trunc'](4.7);
      expect(input).toEqual({ key: spec.canonicalRawKey, value: expected });
      expect(spec.resolve({ rawInputs: { [input.key]: String(input.value) } }, { maxOverride: 10 }).value).toBe(expected);
      expect(spec.writeEdit(cfg, undefined).rawInputs).toEqual({ other: true });
      const zero = { ...cfg, ...spec.writeEdit(cfg, 0) };
      expect(spec.resolve(zero).value).toBe(0);
      expect(spec.serializeXmlValue(zero)).toEqual(spec.preserveExplicitZeroInXml
        ? { key: spec.canonicalRawKey, value: 0 } : undefined);
    }
  });
});

it('owns tree-disabled aliases separately from unmodeled inputs and foreign fields', () => {
  const old = { game: 'poe2', treeVersion: '0_5' } as const;
  expect(getConfigNumericFieldsForContext(old)).not.toContain(wounds);
  expect(getOwnedRawConfigKeys(old).has(wounds.canonicalRawKey)).toBe(true);
  expect(getOwnedRawConfigKeys(old).has('configUnholyResonanceCount')).toBe(false);
  expect(getOwnedRawConfigKeys({ game: 'poe1' }).has(wounds.canonicalRawKey)).toBe(false);
  for (const game of ['poe1', 'poe2'] as const) {
    const keys = getConfigNumericFieldsForContext({ game }).flatMap(field => field.rawAliases);
    expect(new Set(keys).size).toBe(keys.length);
  }
});

it('resolves PoE 2 blood from the actor independently of the UI hint', () => {
  const spec = CONFIG_FIELDS.poe2.bloodCharges;
  expect(spec.resolve(undefined).value).toBe(0);
  expect(spec.resolve(undefined, { maxOverride: 8 }).value).toBe(8);
  expect(spec.resolve({ rawInputs: { overrideBloodCharges: 9 } }, { maxOverride: 6 }).value).toBe(6);
});

describe('Festering Wounds', () => {
  const rawInputs = Object.freeze({
    multiplierFesteringWounds: 15, multiplierFesteringWoundStackCount: 12,
    multiplierFesteringWoundStack: 7, other: true,
  });

  it.each(['0_5', '0.5', '0-5', ' v0_5 ', 'V0.5'])('ignores aliases on tree %s', treeVersion => {
    expect(wounds.resolve({ rawInputs }, { treeVersion })).toEqual({ state: 'unsupported', value: 0 });
    expect(wounds.serializeXmlValue({ rawInputs }, { treeVersion })).toBeUndefined();
  });

  it.each(['1.0', '1_0', 'v1-0', undefined])('honors typed and raw zero on tree %s', treeVersion => {
    const cfg = { festeringWoundsStacks: 0, rawInputs };
    expect(wounds.resolve(cfg, { treeVersion })).toEqual({
      state: 'explicit_zero', value: 0, sourceKey: 'festeringWoundsStacks',
    });
    expect(wounds.serializeXmlValue(cfg, { treeVersion })).toBeUndefined();
    expect(wounds.resolve({ rawInputs: { ...rawInputs, multiplierFesteringWounds: '0' } }, { treeVersion }))
      .toEqual({ state: 'explicit_zero', value: 0, sourceKey: 'multiplierFesteringWounds' });
  });

  it.each([NaN, false, true, ' ', Infinity])('skips invalid first alias %j', value => {
    expect(wounds.resolve({ rawInputs: { ...rawInputs, multiplierFesteringWounds: value } }))
      .toEqual({ state: 'valid', value: 12, sourceKey: 'multiplierFesteringWoundStackCount' });
  });

  it('blocks stale aliases on an invalid typed override, edit, zero or clear', () => {
    const cfg = { ...base, festeringWoundsStacks: NaN, rawInputs };
    expect(wounds.resolve(cfg)).toEqual({ state: 'invalid', value: 0, sourceKey: 'festeringWoundsStacks' });
    for (const next of [0, undefined, 27]) {
      const patch = wounds.writeEdit(cfg, next);
      expect(patch).toEqual({ festeringWoundsStacks: next ? 20 : undefined, rawInputs: { other: true } });
      expect(wounds.resolve({ ...cfg, ...patch }).value).toBe(next ? 20 : 0);
    }
  });
});

describe('Trinity raw resonance', () => {
  it.each([
    [0, 0, 0, false], [1, 1, 0, false], [5, 5, 0, false], [10, 10, 0, false],
    [11, 11, 0, false], [29, 29, 0, false], [30, 30, 1, false], ['249.9', 249, 8, false],
    [249, 249, 8, false], [250, 250, 8, true], [299, 299, 9, true], [300, 300, 10, true],
    [-1, 0, 0, false], [999, 300, 10, true], [NaN, 0, 0, false], [undefined, 0, 0, false],
  ] as const)('PoE 2 input %s gives %i raw and %i stacks', (input, raw, stacks, threshold) => {
    const cfg = { rawInputs: { configResonanceCount: input } };
    const { value } = trinity2.resolve(cfg);
    expect(value).toBe(raw);
    expect(derivePoe2TrinityStacksFromRaw(value)).toBe(stacks);
    expect(derivePoe2TrinityStacksFromRaw(input)).toBe(stacks);
    expect(value >= 250).toBe(threshold);
  });

  it.each([[0, 0], ['12.8', 12], [49, 49], [50, 50], [-1, 0], [300, 50], [NaN, 50], [undefined, 50]] as const)(
    'PoE 1 input %s gives %i raw', (input, expected) => {
      expect(trinity1.resolve({ rawInputs: { configResonanceCount: input } }).value).toBe(expected);
    },
  );
});

describe('PoE 1 Blood Charges', () => {
  it.each([
    [{}, undefined, 5], [{ overrideBloodCharges: 10 }, undefined, 5],
    [{}, 9, 9], [{ overrideBloodCharges: 10 }, 9, 9], [{ multiplierBloodCharges: '7.8' }, 9, 7],
    [{ overrideBloodCharges: false, multiplierBloodCharges: 8 }, 9, 8],
    [{ overrideBloodCharges: 0, multiplierBloodCharges: 8 }, 9, 0],
    [{ useBloodCharges: false, overrideBloodCharges: 8 }, 9, 0], [{}, 0, 0],
  ] as const)('resolves %j at cap %s to %i', (rawInputs, maxOverride, expected) => {
    expect(blood.resolve({ rawInputs }, { maxOverride }).value).toBe(expected);
  });

  it('preserves a Vaal Reap override while disabled and canonicalizes its alias', () => {
    const cfg = { ...base, rawInputs: { useBloodCharges: false, multiplierBloodCharges: 9 } };
    expect(blood.serializeXmlValue(cfg)).toEqual({ key: 'overrideBloodCharges', value: 9 });
    expect(blood.writeEdit(cfg, 9).rawInputs).toEqual({ useBloodCharges: false, overrideBloodCharges: 9 });
  });
});

describe('numeric storage and input ceilings', () => {
  it.each([
    [CONFIG_FIELDS.poe1.lifeSpentRecently, 200000],
    [CONFIG_FIELDS.poe1.intensity, 4],
    [CONFIG_FIELDS.poe2.enemyFrozenPast8s, 70],
    [CONFIG_FIELDS.poe2.demonFormStacks, 120],
    [CONFIG_FIELDS.poe2.rage, 110],
  ] as const)('retains $0.id across import, edit, clear and re-entry', (field, value) => {
    let cfg: BuildConfig = { ...base, rawInputs: { [field.canonicalRawKey]: value } };
    expect(field.inputMax).toBeUndefined();
    expect(field.uiMax).toBeLessThan(value);
    expect(field.storedValue(cfg)).toBe(value);
    for (const input of [String(value + 1), '', String(value + 2)]) {
      cfg = { ...cfg, ...field.writeEdit(cfg, field.parseValue(input)) };
      expect(field.serializeXmlValue(cfg)?.value).toBe(input ? Number(input) : undefined);
    }
    expect(field.resolve(cfg, { maxOverride: 2 }).value).toBe(2);
    expect(field.storedValue(cfg)).toBe(value + 2);
  });

  it('preserves upstream hard limits', () => {
    expect(wounds.inputMax).toBe(20);
    expect(wounds.parseValue('21')).toBe(20);
  });
});

it('keeps PoE 1 skill overrides distinct from absent fields across worker copies', () => {
  for (const key of ['inventionMineTrapPlacedDuration', 'MomentumSwiftnessStacks', 'steelWards', 'multiplierCritRecently', 'aspectOfTheSpiderWebStacks', 'sacrificedRageCount', 'voltaxicBurstSpellsQueued'] as const) {
    const field = CONFIG_FIELDS.poe1[key];
    expect(field.resolve(base).state).toBe('absent');
    for (const count of [0, 3, 12]) {
      const copy = structuredClone({ ...base, ...field.writeEdit(base, count) });
      expect(field.resolve(copy)).toEqual({ value: count, sourceKey: key, state: count ? 'valid' : 'explicit_zero' });
      expect(field.resolve(copy, { game: 'poe2' }).state).toBe('unsupported');
    }
  }
});

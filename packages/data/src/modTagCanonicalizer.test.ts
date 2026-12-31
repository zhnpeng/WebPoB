import { ModFlag, type CompiledGemMod, type ModTag } from '@webpob/core';
import { expect, it } from 'vitest';
import { getGemsForGame, setRegisteredGems } from './gems.js';
import { canonicalizeCompiledGemMod, type GemTagContext } from './modTagCanonicalizer.js';
import { registerGemsData, type CompactCompiledMod, type CompactGemsPayload } from './treeLoader.js';

const poe1 = { game: 'poe1', gemId: 'poe1_test' } as const;
const poe2 = { game: 'poe2', gemId: 'poe2_test' } as const;

function canonicalTag(tag: ModTag, context: GemTagContext = poe1, fields: Partial<CompiledGemMod> = {}) {
  return canonicalizeCompiledGemMod({
    name: 'Damage', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, ...fields, tags: [tag],
  }, context).tags?.[0];
}

it('hydrates threshold lists, upper bounds, dynamic bounds and negation', () => {
  expect(canonicalTag({ type: 'Condition', var: 'MultiplierThreshold:PowerCharge|FrenzyCharge:2:upper', neg: true }))
    .toEqual({ type: 'MultiplierThreshold', varList: ['PowerCharge', 'FrenzyCharge'], threshold: 2, upper: true, neg: true });
  expect(canonicalTag({ type: 'Condition', var: 'StatThreshold:Armour|Evasion:RequiredDefence' }))
    .toEqual({ type: 'StatThreshold', statList: ['Armour', 'Evasion'], threshold: 0, thresholdVar: 'RequiredDefence' });
  expect(canonicalTag({ type: 'Condition', var: 'StatThreshold:Life:upper' }))
    .toEqual({ type: 'StatThreshold', stat: 'Life', threshold: 0, upper: true });
});

it('restores the missing Attrition and Refraction threshold variables in their gem scope', () => {
  const presence: ModTag = { type: 'Condition', var: 'MultiplierThreshold:EnemyPresenceSeconds:0' };
  expect(canonicalTag(presence, { ...poe2, gemId: 'poe2_attrition' }, { name: 'CanCull' }))
    .toEqual({ type: 'MultiplierThreshold', var: 'EnemyPresenceSeconds', threshold: 0, thresholdVar: 'AttritionCullSeconds' });
  expect(canonicalTag(presence, poe2, { name: 'CanCull' }))
    .toEqual({ type: 'MultiplierThreshold', var: 'EnemyPresenceSeconds', threshold: 0 });
  for (const gemId of ['poe2_refractionsupport', 'poe2_refractionsupporttwo']) {
    expect(canonicalTag({ type: 'Condition', var: 'MultiplierThreshold:ValourStacks:0' }, { ...poe2, gemId }))
      .toEqual({ type: 'MultiplierThreshold', var: 'ValourStacks', threshold: 0, thresholdVar: 'RefractionMinimumValour' });
  }
});

it('preserves skill filters and restores negation for the Reaper penalties', () => {
  expect(canonicalTag({ type: 'Condition', var: 'SkillName:Cleave' }))
    .toEqual({ type: 'SkillName', skillName: 'Cleave', includeTransfigured: true });
  expect(canonicalTag({ type: 'Condition', var: 'SkillId:ZombieSlam', neg: true }))
    .toEqual({ type: 'SkillId', skillId: 'ZombieSlam', neg: true });
  expect(canonicalTag({ type: 'Condition', var: 'SkillName:Summon Reaper' },
    { ...poe1, gemId: 'poe1_summonreaperaltx' }, { name: 'Life', type: 'MORE', target: 'minion', value: -29 }))
    .toEqual({ type: 'SkillName', skillName: 'Summon Reaper', includeTransfigured: true, neg: true });
});

it('hydrates explicit and bare distance ramps and preserves Shield Charge hit scope', () => {
  const bare: ModTag = { type: 'Condition', var: 'DistanceRamp' };
  expect(canonicalTag(bare)).toEqual({ type: 'DistanceRamp' });
  expect(canonicalTag({ type: 'Condition', var: 'DistanceRamp:10:-0.2,25:0,70:0.6' }))
    .toEqual({ type: 'DistanceRamp', ramp: [[10, -0.2], [25, 0], [70, 0.6]] });
  const shieldCharge = canonicalizeCompiledGemMod({
    name: 'Damage', type: 'MORE', value: 100, flags: 0, keywordFlags: 0, tags: [bare],
  }, { ...poe1, gemId: 'poe1_shieldcharge' });
  expect(shieldCharge).toMatchObject({ flags: ModFlag.Hit, tags: [{ type: 'DistanceRamp', ramp: [[0, 0], [60, 1]] }] });
});

it('preserves numeric percentages and distinguishes continuous values from whole flask charges', () => {
  expect(canonicalTag({ type: 'Condition', var: 'PercentStat:Life:12.5' }))
    .toEqual({ type: 'PercentStat', stat: 'Life', percent: 12.5, continuous: true });
  expect(canonicalTag({ type: 'Condition', var: 'PercentStat:ManaUnreserved:ArcaneCloakConsumedMana' }))
    .toEqual({ type: 'PercentStat', stat: 'ManaUnreserved', percentVar: 'ArcaneCloakConsumedMana', continuous: true });
  expect(canonicalTag({ type: 'Condition', var: 'PercentStat:ManaFlask2MaxCharges:ManaFlaskMaxChargesPercent' },
    poe2, { name: 'Multiplier:ManaFlaskChargeConsumed' }))
    .toEqual({ type: 'PercentStat', stat: 'ManaFlask2MaxCharges', percentVar: 'ManaFlaskMaxChargesPercent', floor: true });
});

it('preserves actor and limit metadata on divided multipliers and restores upstream total limits', () => {
  expect(canonicalTag({
    type: 'Multiplier', var: 'EnemyPresenceSeconds', div: 2, base: 1, actor: 'enemy',
    limit: 10, limitVar: 'AttritionMaxDamage', limitNegTotal: true,
  })).toEqual({
    type: 'PerStat', stat: 'EnemyPresenceSeconds', div: 2, base: 1, actor: 'enemy',
    limit: 10, limitVar: 'AttritionMaxDamage', limitNegTotal: true,
  });
  expect(canonicalTag({ type: 'Multiplier', var: 'ResonanceCount', div: 30, actor: 'parent' }, poe2))
    .toEqual({ type: 'Multiplier', var: 'ResonanceCount', actor: 'parent' });
  expect(canonicalTag({ type: 'Multiplier', var: 'ChannellingTime', limit: 60 },
    { ...poe1, gemId: 'poe1_supportfocusedchannelling' }))
    .toEqual({ type: 'Multiplier', var: 'ChannellingTime', limit: 60, limitTotal: true });
});

it('canonicalizes every compiled modifier location without mutating the compact payload', () => {
  const raw: CompactCompiledMod = { n: 'Damage', t: 'MORE', v: 10, tags: [{ type: 'Condition', var: 'SkillName:Cleave' }] };
  const payload: CompactGemsPayload = {
    game: 'poe1',
    count: 1,
    gems: [{
      id: poe1.gemId, en: 'Canonicalizer Test', cat: 'active', color: 'red', tags: [],
      cmods: [raw], qmods: [raw], ls: { '1': { cmods: [raw] } },
      parts: [{ idx: 1, name: 'Test Part', cmods: [raw], ls: { '1': { cmods: [raw] } } }],
    }],
  };
  const previous = getGemsForGame('poe1');
  const before = structuredClone(payload);
  try {
    const gem = registerGemsData('poe1', payload).find(entry => entry.id === poe1.gemId)!;
    const part = gem.parts?.[0];
    const canonical = { type: 'SkillName', skillName: 'Cleave', includeTransfigured: true };
    for (const mods of [gem.compiledMods, gem.qualityCompiledMods, gem.levelScaling?.[1]?.compiledMods,
      part?.compiledMods, part?.levels?.[1]?.compiledMods]) {
      expect(mods?.[0]?.tags).toEqual([canonical]);
    }
    expect(payload).toEqual(before);
  } finally {
    setRegisteredGems('poe1', previous);
  }
});

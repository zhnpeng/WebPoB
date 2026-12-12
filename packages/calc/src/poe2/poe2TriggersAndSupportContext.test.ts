import { describe, expect, it } from 'vitest';
import { ModFlag, type GemDefinition } from '@webpob/core';
import { calcSocketedSkillEnergy, poe2EnergyRefundOutcomes, resolvePoe2EnergyTrigger } from './poe2MetaTriggers.js';
import { prunePoe2SupportContexts } from './poe2SupportGrantedSkills.js';

const gem = (id: string, name: string, extra: Partial<GemDefinition> = {}): GemDefinition => ({
  id, name: { en: name, zh: name }, category: 'active', game: 'poe2', color: 'blue', tags: ['Spell'],
  modFlags: ModFlag.Spell, keywordFlags: 0, stats: [], castTime: 0, ...extra,
});
const inst = (gemId: string) => ({ instanceId: gemId, gemId, level: 20, quality: 0, enabled: true });

describe('PoE2 energy trigger and support contexts', () => {
  it('uses Comet 2.4 seconds and Spark 0.7 seconds for 240/70 Energy', () => {
    expect(calcSocketedSkillEnergy(gem('comet', 'Comet', { castTime: 2.4 }))).toBe(240);
    expect(calcSocketedSkillEnergy(gem('spark', 'Spark', { castTime: 0.7 }))).toBe(70);
  });

  it('computes Cast on Dodge max Energy 310 and upstream trigger rate', () => {
    const meta = gem('dodge', 'Cast on Dodge', { skillData: { energyPerMetreDodgeRolling: 2, maxEnergyFromSocketedSkills: 1 }, compiledMods: [{ name: 'EnergyGenerated', type: 'INC', value: 57, flags: 0, keywordFlags: 0 }] });
    const out = resolvePoe2EnergyTrigger({ meta: { def: meta, inst: inst(meta.id) }, payloads: [
      { def: gem('comet', 'Comet', { castTime: 2.4 }), inst: inst('comet') },
      { def: gem('spark', 'Spark', { castTime: 0.7 }), inst: inst('spark') },
    ] });
    expect(out.maxEnergy).toBe(310);
    expect(out.triggerRate).toBeCloseTo(0.0404, 3);
  });

  it('keeps per-skill refund outcomes independent', () => {
    const outcomes = poe2EnergyRefundOutcomes([240, 70], 0.35);
    expect([...outcomes.values()].reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(outcomes.has(120)).toBe(true);
  });

  it('prunes support contexts while retaining both contexts when both are supported', () => {
    const spell = gem('spell', 'Mana Flare (Spell)', { supportContext: 'spell' });
    const attack = gem('attack', 'Mana Flare (Attack)', { supportContext: 'attack', modFlags: ModFlag.Attack });
    expect(prunePoe2SupportContexts([{ def: spell }, { def: attack }], { attack: false, spell: true })).toHaveLength(1);
    expect(prunePoe2SupportContexts([{ def: spell }, { def: attack }], { attack: true, spell: true })).toHaveLength(2);
    expect(prunePoe2SupportContexts([{ def: spell }, { def: attack }], { attack: false, spell: false })).toHaveLength(1);
  });
});

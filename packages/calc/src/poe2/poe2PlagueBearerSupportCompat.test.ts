import { describe, expect, it } from 'vitest';
import type { GemDefinition, SkillGroup } from '@webpob/core';
import { createEmptyBuild, registerGemsData } from '@webpob/data';
import { ModDB } from '../modDb.js';
import { canSupportActiveSkill, resolveCompatibleSupports } from '../supportCompatibility.js';
import { enumerateGroupActiveSkills } from './poe2SupportGrantedSkills.js';
import { evaluateSpiritReservations } from './spiritReservation.js';

const nova = {
  id: 'PlagueBearerNovaPlayer',
  skillTypes: ['Area', 'UsableWhileMoving', 'Nova', 'Physical', 'Chaos', 'Hit', 'UsableWhileShapeshifted'],
};
const plague: GemDefinition = {
  id: 'poe2_plaguebearer', altIds: ['PlagueBearerPlayer'], game: 'poe2', category: 'active',
  name: { en: 'Plague Bearer', zh: '瘟疫使者' }, color: 'green', tags: ['buff', 'physical', 'chaos'],
  modFlags: 0, keywordFlags: 0, stats: [],
  skillTypes: ['Buff', 'Persistent', 'HasReservation', 'OngoingSkill', 'AttackInPlace'],
  additionalSkillTypeSets: [nova],
};

function support(id: string, requireSkillTypes: string[], extra: Partial<GemDefinition> = {}): GemDefinition {
  return {
    id, game: 'poe2', category: 'support', name: { en: id, zh: id }, color: 'green',
    tags: ['support'], modFlags: 0, keywordFlags: 0, stats: [], requireSkillTypes, ...extra,
  };
}

const bursting = support('Bursting Plague', ['Hit'], {
  altIds: ['SupportBurstingPlaguePlayer'], ignoreMinionTypes: true,
});
const compatible = [
  support('Astral Projection', ['Nova']), bursting, support('Execute II', ['Hit']),
  support('Chaos Mastery', ['Chaos']), support('Physical Mastery', ['Physical']),
  ...['Vitality I', 'Vitality II', 'Cannibalism I'].map(name => support(name, ['Persistent', 'Buff', 'AND'])),
  support('Efficiency', ['Area'], { excludeSkillTypes: ['Persistent'] }),
  support('Momentum', ['Hit'], { excludeSkillTypes: ['Persistent'] }),
  support('Hourglass', ['Damage'], { excludeSkillTypes: ['Persistent', 'Cooldown'], addSkillTypes: ['Cooldown'] }),
];
const incompatible = [
  ...['Spell', 'Projectile', 'Bow'].map(type => support(type, [type])),
  support('Mixed requirement', ['Persistent', 'Hit', 'AND']),
];

function group(ids: string[]): SkillGroup {
  return { id: 'group', label: '', enabled: true, gems: ids.map((gemId, i) => ({
    instanceId: String(i), gemId, level: i === 0 ? 20 : 1, quality: 0, enabled: true,
  })) };
}

describe('Plague Bearer independent support targets', () => {
  it('accepts each buff or nova support once and rejects requirements spanning both effects', () => {
    for (const gem of compatible) expect(canSupportActiveSkill(gem, plague), gem.id).toBe(true);
    for (const gem of incompatible) expect(canSupportActiveSkill(gem, plague), gem.id).toBe(false);
    const result = resolveCompatibleSupports(plague, [...compatible, ...incompatible]);
    expect(result.compatible).toEqual(compatible);
    expect(result.rejected.map(r => r.entry)).toEqual(incompatible);
    expect(result.effectiveSkillTypes.has('cooldown')).toBe(false);
    expect(result.effectiveSkillTypeProfiles[1]?.effectiveSkillTypes.has('cooldown')).toBe(true);
  });

  it('restricts explicit type overrides to the selected effect', () => {
    const opts = { effectiveSkillTypes: plague.skillTypes };
    expect(canSupportActiveSkill(bursting, plague, opts)).toBe(false);
    expect(resolveCompatibleSupports(plague, [bursting], opts).compatible).toEqual([]);
    const buffOnly = support('Buff only', ['Persistent', 'Buff', 'AND']);
    expect(canSupportActiveSkill(buffOnly, plague, { effectiveSkillTypes: nova.skillTypes })).toBe(false);
  });

  it('chains type adders to a fixed point on their own effect only', () => {
    const first = support('First', ['Nova'], { addSkillTypes: ['Spell'] });
    const next = support('Next', ['Spell'], { addSkillTypes: ['Projectile'] });
    const unlocked = support('Unlocked', ['Projectile'], { excludeSkillTypes: ['Persistent'] });
    const blocked = support('Blocked', ['Projectile', 'Persistent', 'AND']);
    const result = resolveCompatibleSupports(plague, [blocked, unlocked, next, first]);
    expect(result.compatible).toEqual([unlocked, next, first]);
    expect(result.addedSkillTypes.size).toBe(0);
    expect(result.effectiveSkillTypeProfiles[1]?.effectiveSkillTypes.has('projectile')).toBe(true);
  });

  it('respects cannotBeSupported independently on the primary and additional effects', () => {
    const blocked = { ...plague, cannotBeSupported: true, additionalSkillTypeSets: [{ ...nova, cannotBeSupported: true }] };
    for (const gem of compatible) expect(canSupportActiveSkill(gem, blocked)).toBe(false);
    expect(resolveCompatibleSupports(blocked, compatible).compatible).toEqual([]);
    expect(canSupportActiveSkill(bursting, { ...plague, cannotBeSupported: true })).toBe(true);
    expect(canSupportActiveSkill(bursting, { ...blocked, cannotBeSupported: false })).toBe(false);
  });

  it('uses minion types only for requirements and honors ignoreMinionTypes', () => {
    const active = { ...plague, additionalSkillTypeSets: [{ skillTypes: ['Minion'], minionSkillTypes: ['Hit', 'Channel'] }] };
    const allowed = support('Minion hit', ['Hit'], { excludeSkillTypes: ['Channel'] });
    expect(canSupportActiveSkill(bursting, active)).toBe(false);
    expect(canSupportActiveSkill(allowed, active)).toBe(true);
    expect(resolveCompatibleSupports(active, [bursting, allowed]).compatible).toEqual([allowed]);
  });

  it('links Bursting Plague to the nova and inherits its level for Plague Burst', () => {
    const lookup = (id: string) => [plague, bursting].find(g => g.id === id);
    const effects = enumerateGroupActiveSkills('poe2', group([plague.id, bursting.id]), lookup);
    expect(effects[0]!.supportedBy).toBeUndefined();
    expect(effects[1]).toMatchObject({ def: { skillTypes: nova.skillTypes }, supportedBy: ['1'] });
    expect(effects[2]).toMatchObject({
      def: { altIds: ['PlagueBurstPlayer'] }, inst: { level: 20 }, supportInstanceId: '1',
    });
    expect(effects).toHaveLength(3);
  });

  it('does not emit Plague Burst if the only hitting effect is blocked', () => {
    const blocked = { ...plague, additionalSkillTypeSets: [{ ...nova, cannotBeSupported: true }] };
    const lookup = (id: string) => [blocked, bursting].find(g => g.id === id);
    const effects = enumerateGroupActiveSkills('poe2', group([plague.id, bursting.id]), lookup);
    expect(effects.map(effect => effect.def.id)).toEqual([plague.id, 'poe2_plaguebearernovaplayer']);
  });

  it('applies both secondary mastery levels and primary support costs to one reservation', () => {
    // Use a level-sensitive reservation table so the two mastery bonuses are observable.
    registerGemsData('poe2', { game: 'poe2', count: 5, gems: [
      { id: 'test-active', en: 'Test reservation', cat: 'active', color: 'green', tags: plague.tags,
        altIds: ['SummonSkeletalArsonistsPlayer'], stypes: plague.skillTypes, astypes: [{ st: nova.skillTypes }] },
      ...['Chaos', 'Physical'].map(type => ({
        id: type, en: type + ' Mastery', cat: 'support' as const, color: 'blue' as const, tags: ['support'],
        reqTypes: [type], cmods: [{ n: 'SupportedGemLevel:' + type, t: 'BASE' as const, v: 1 }],
      })),
      { id: 'vit', en: 'Vitality I', cat: 'support', color: 'red', tags: ['support'], reqTypes: ['Buff'], sr: 20 },
      { id: 'can', en: 'Cannibalism I', cat: 'support', color: 'red', tags: ['support'], reqTypes: ['Persistent'], sr: 15 },
    ] });
    const build = createEmptyBuild('poe2');
    build.skills = [group(['test-active', 'Chaos', 'Physical', 'vit', 'can'])];
    build.skills[0]!.gems[0]!.level = 1;
    expect(evaluateSpiritReservations(build, new ModDB(), 200).total).toBe(50 + 20 + 15);
  });

  it('matches Expanse on official catalog Ancestral Cry without primary Triggered pollution', async () => {
    const { readFileSync } = await import('node:fs');
    const { getGemsForGame } = await import('@webpob/data');
    const catalog = JSON.parse(
      readFileSync(new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8'),
    );
    registerGemsData('poe2', catalog);
    const gems = getGemsForGame('poe2');
    const ancestral = gems.find(g => g.id === 'poe2_ancestralcry')!;
    const expanse = gems.find(g => g.name.en === 'Expanse')!;
    expect(ancestral).toBeDefined();
    expect(expanse).toBeDefined();
    expect(ancestral.skillTypes).not.toContain('Triggered');
    expect(canSupportActiveSkill(expanse, ancestral)).toBe(true);
    expect(resolveCompatibleSupports(ancestral, [expanse]).compatible.map(g => g.id)).toEqual([expanse.id]);

    const stormCaster = gems.find(g => g.id === 'poe2_stormcaster')!;
    const coldMastery = gems.find(g => g.name.en === 'Cold Mastery')!;
    const lightningMastery = gems.find(g => g.name.en === 'Lightning Mastery')!;
    expect(stormCaster.skillTypes).toContain('Cold');
    expect(stormCaster.skillTypes).not.toContain('Lightning');
    expect(canSupportActiveSkill(coldMastery, stormCaster)).toBe(true);
    expect(canSupportActiveSkill(lightningMastery, stormCaster)).toBe(false);
    expect(resolveCompatibleSupports(stormCaster, [coldMastery, lightningMastery]).compatible.map(g => g.id))
      .toEqual([coldMastery.id]);
  });
});

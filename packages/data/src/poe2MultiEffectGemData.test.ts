import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { getGemsForGame, setRegisteredGems } from './gems.js';
import { registerGemsData, type CompactGemsPayload } from './treeLoader.js';

describe('PoE 2 support compatibility in the official gem catalog', () => {
  const previous = getGemsForGame('poe2');
  const file = new URL('../../../apps/web/public/data/poe2-gems.json', import.meta.url);
  const payload = JSON.parse(readFileSync(file, 'utf8')) as CompactGemsPayload;
  registerGemsData('poe2', payload);
  afterAll(() => setRegisteredGems('poe2', previous));
  const gems = getGemsForGame('poe2');
  const byId = new Map(gems.map(gem => [gem.id, gem]));

  it('keeps Plague Bearer reservation types separate from its damaging nova', () => {
    const gem = byId.get('poe2_plaguebearer')!;
    expect(new Set(gem.skillTypes)).toEqual(new Set([
      'AttackInPlace', 'Buff', 'HasReservation', 'OngoingSkill', 'Persistent',
    ]));
    const nova = gem.additionalSkillTypeSets?.find(effect => effect.id === 'PlagueBearerNovaPlayer');
    expect(new Set(nova?.skillTypes)).toEqual(new Set([
      'Area', 'UsableWhileMoving', 'Nova', 'Physical', 'Chaos', 'Hit', 'UsableWhileShapeshifted',
    ]));
  });

  it('keeps primary active skillTypes clean from secondary Triggered/TriggeredByTrap pollution', () => {
    const ancestral = byId.get('poe2_ancestralcry')!;
    expect(ancestral.skillTypes).toContain('Area');
    expect(ancestral.skillTypes).toContain('Warcry');
    expect(ancestral.skillTypes).not.toContain('Triggered');
    expect(ancestral.additionalSkillTypeSets?.some(e => e.skillTypes.includes('Triggered'))).toBe(true);

    const clusterTrap = byId.get('poe2_clustertrap')!;
    expect(clusterTrap.skillTypes).toContain('ThrowsTrap');
    expect(clusterTrap.skillTypes).not.toContain('TriggeredByTrap');
    expect(clusterTrap.additionalSkillTypeSets?.some(e =>
      e.skillTypes.includes('Triggered') && e.skillTypes.includes('TriggeredByTrap'),
    )).toBe(true);

    const warBanner = byId.get('poe2_warbanner')!;
    expect(warBanner.skillTypes).not.toContain('Triggered');
    expect(warBanner.additionalSkillTypeSets?.length).toBeGreaterThan(0);
  });

  it('hydrates additional active effects including their own minion types', () => {
    const multi = gems.filter(gem => gem.category === 'active' && gem.additionalSkillTypeSets?.length);
    expect(multi.length).toBeGreaterThanOrEqual(100);
    expect(multi.map(gem => gem.name.en)).toEqual(expect.arrayContaining([
      'Charged Staff', 'Temper Weapon', 'Magma Barrier', 'Lunar Blessing', 'Serpent Bearer', 'Slicing Winds',
    ]));
    const wolf = byId.get('poe2_wolfpounce')?.additionalSkillTypeSets
      ?.find(effect => effect.id === 'WolfPounceSummonWolfPlayer');
    expect(wolf?.minionSkillTypes).toEqual(expect.arrayContaining(['Attack', 'Hit', 'Melee']));
  });

  it('honors minion exclusions and unsupported active effects', () => {
    expect(byId.get('poe2_supportburstingplague')?.ignoreMinionTypes).toBe(true);
    expect(gems.filter(gem => gem.category === 'support' && gem.ignoreMinionTypes).length)
      .toBeGreaterThanOrEqual(150);
    expect(byId.get('poe2_triggeredabyssalapparition')?.cannotBeSupported).toBe(true);
  });

  it('preserves the order of Unleash support expressions', () => {
    const unleash = byId.get('poe2_unleashsupport')!;
    expect(unleash.requireSkillTypes).toEqual(['Unleashable', 'Spell', 'AND']);
    expect(unleash.excludeSkillTypes).toEqual([
      'UsedByProxy', 'Triggered', 'Persistent', 'Instant', 'Channel', 'Cooldown',
      'ComboStacking', 'HasSeals', 'SupportedByUnleash', 'NOT', 'AND',
    ]);
  });

  it('uses the same 1.0 trigger and trap names on active and support effects', () => {
    const active = gems.flatMap(gem => [gem, ...(gem.additionalSkillTypeSets ?? [])])
      .flatMap(effect => [...(effect.skillTypes ?? []), ...(effect.minionSkillTypes ?? [])]);
    const support = gems.flatMap(gem => [
      ...(gem.requireSkillTypes ?? []), ...(gem.excludeSkillTypes ?? []), ...(gem.addSkillTypes ?? []),
    ]);
    expect(payload.gems.filter(gem => gem.stypes && new Set(gem.stypes).size !== gem.stypes.length)).toEqual([]);
    for (const types of [active, support]) {
      expect(types).toContain('TriggersOtherSkill');
      expect(types).toContain('TriggeredByTrap');
      expect(types).not.toContain('Triggers');
      expect(types).not.toContain('Trapped');
    }
  });
});

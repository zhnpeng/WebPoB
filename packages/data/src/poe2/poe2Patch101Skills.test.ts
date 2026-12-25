import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CompactGemEntry, CompactGemsPayload, CompactSkillPartEntry } from '../treeLoader.js';

const payload = JSON.parse(readFileSync(
  new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8',
)) as CompactGemsPayload;
const byId = new Map(payload.gems.map(g => [g.id, g]));
const gem = (id: string) => byId.get('poe2_' + id)!;
const at = (skill: CompactGemEntry | CompactSkillPartEntry, level: number) =>
  level === 20 ? skill : skill.ls![level]!;

describe('PoE 2 skill stat sets', () => {
  it('uses the explicit two-weapon stat on each hit, independent of the dual-wield penalty', () => {
    for (const id of ['cyclone', 'arcticcyclone', 'earthshatter', 'volcanicfissure', 'bladeconduit',
      'eviscerate', 'gladiatorsprowess', 'guillotine', 'sandblast']) {
      expect(gem(id).sdata?.doubleHitsWhenDualWielding, id).toBe(true);
    }
    for (const [id, parts] of Object.entries({
      cyclone: [1, 2, 3], arcticcyclone: [1, 2, 3], earthshatter: [1, 2], gladiatorsprowess: [1],
      swordslash: [2], haemorrhage: [2], perforate: [3, 4], sandblast: [2], sandscour: [1],
      chargedslash: [1], engage: [1],
    })) {
      const skill = gem(id);
      expect(skill.parts!.filter(p => p.sdata?.doubleHitsWhenDualWielding ?? skill.sdata?.doubleHitsWhenDualWielding)
        .map(p => p.idx), id).toEqual(parts);
    }
    for (const id of ['forgeofthemoltenone', 'tempestofthesnowypeaks']) {
      expect(gem(id).sdata?.doubleHitsWhenDualWielding).toBeUndefined();
    }
  });

  it('stores hit intervals in seconds on the applicable part', () => {
    expect(gem('batwingbrume').sdata?.hitTimeOverride).toBe(0.33);
    expect(gem('voltaicbarrier').sdata?.hitTimeOverride).toBe(0.25);
    for (const [id, idx] of Object.entries({
      worldcutter: 3, swordslash: 4, sandblast: 2, perforate: 4, sandscour: 2, bladeplunge: 5, gladiatorsprowess: 3,
    })) {
      expect(gem(id).parts![idx - 1]!.sdata?.hitTimeOverride, id).toBe(0.15);
    }
    expect(gem('worldcutter').parts![0]!.sdata?.hitTimeOverride).toBeUndefined();
    for (const [id, interval] of Object.entries({
      archonofchayulatornadoplayer: 0.2, stormcaster: 0.2, eternalscreams: 0.5, geyser: 0.15,
    })) {
      expect(gem(id).sdata?.hitTimeOverride, id).toBe(interval);
    }
    for (const [id, intervals] of Object.entries({
      perfectsquall: [0, 0.66, 0.66], bladesoftheblackguard: [0, 0.8], solarorb: [1.4, 0],
    })) {
      const skill = gem(id);
      expect(skill.parts!.map(p => p.sdata?.hitTimeOverride ?? skill.sdata?.hitTimeOverride ?? 0), id).toEqual(intervals);
    }
  });

  it('separates flask quality from the damage and area per converted poison', () => {
    const acid = gem('ascendancypoisonousconcoction');
    expect(acid.qmods).toContainEqual({ n: 'AreaOfEffectRadius', t: 'BASE', v: 0.02, tags: [{ type: 'SkillPart', skillPart: 1 }] });
    const cloud = acid.parts![1]!;
    expect(cloud).toMatchObject({ name: 'Gas Cloud', sdata: { radius: 15, duration: 6, fakeHit: true } });
    for (let level = 1; level <= 40; level++) {
      for (const n of ['Damage', 'AreaOfEffect']) {
        expect(at(cloud, level).cmods).toContainEqual({
          n, t: 'MORE', v: 30, tags: [{ type: 'Multiplier', actor: 'enemy', var: 'PoisonsConverted' }],
        });
      }
    }
  });

  it('keeps fire damage and multipliers in sync for all 40 levels of the two explosive hits', () => {
    const skill = gem('ascendancyexplosiveconcoction');
    const mini = skill.parts![1]!;
    expect(mini).toMatchObject({ name: 'Mini Flasks', sdata: { radius: 14, extraBaseProjectiles: 3, fixedProjectileCount: true } });
    expect([1, 20, 40].map(l => at(mini, l).am)).toEqual([80, 327, 1448]);
    expect([1, 20, 40].map(l => at(skill, l).am)).toEqual([100, 408, 1810]);
    for (let level = 1; level <= 40; level++) {
      const primary = at(skill, level);
      const secondary = at(mini, level);
      expect(secondary.am).toBeLessThan(primary.am!);
      expect(secondary.cmods).toContainEqual({ n: 'CannotIgnite', t: 'FLAG', v: true });
      expect(secondary.cmods?.some(m => m.n === 'EnemyIgniteChance')).toBe(false);
      const values = ['FireMin', 'FireMax'].map(name => {
        const mod = primary.cmods!.find(m => m.n === name)!;
        expect(secondary.cmods).toContainEqual(mod);
        return mod.v;
      });
      const lines = level === 20 ? skill.st : skill.ls![level]!.st;
      expect(lines).toContain(`Adds ${values[0]} to ${values[1]} Fire Damage`);
    }
    expect(skill.st).toContain('Adds 461 to 691 Fire Damage');
    expect(gem('ascendancybleedingconcoction').sdata?.aggravateBleedingOnHitChance).toBe(100);
    expect(gem('ascendancyfulminatingconcoction').st).toContain('Adds 224 to 672 Lightning Damage');
    expect(gem('ascendancyshatteringconcoction').st).toContain('Adds 333 to 499 Cold Damage');
  });

  it('models Radiance as a non-critical ignite and keeps the reservation aliases and weapon multipliers', () => {
    expect(gem('radiance')).toMatchObject({
      sdata: { fakeHit: true, showAverage: false },
      cmods: [
        { n: 'EnemyIgniteChance', t: 'BASE', v: 100 },
        { n: 'NeverCrit', t: 'FLAG', v: true },
        { n: 'LightRadiusAppliesToAreaOfEffect', t: 'BASE', v: 100 },
      ],
    });
    const queen = gem('queensprocession');
    expect(queen.altIds).toEqual(expect.arrayContaining([
      'SkillGemQueensProcessionReservation', 'Metadata/Items/Gems/SkillGemQueensProcessionReservation',
    ]));
    expect([1, 20, 40].map(l => at(queen, l).am)).toEqual([21, 65, 174]);
    expect(queen.stypes).toContain('Attack');
    for (const key of ['NonWeaponAttack', 'UseGlobalStats']) expect(queen.stypes).not.toContain(key);
    expect(queen.cmods).toContainEqual({ n: 'ImpaleHits', t: 'BASE', v: 2 });
    expect(queen.cmods).toContainEqual({ n: 'ImpaleEffect', t: 'MORE', v: 200 });
  });

  it('preserves triggered skill levels, aftershock penalties and weapon restrictions', () => {
    const shadow = gem('shadowillusion');
    expect([1, 20, 40].map(l => at(shadow, l).am)).toEqual([350, 1268, 4605]);
    expect(shadow.altIds).toContain('ExplodeShadowIllusionPlayer');
    expect(shadow.altIds?.some(id => /sprint/i.test(id))).toBe(false);
    const cry = gem('intimidate');
    expect([8, 9, 20, 40].map(l => at(cry, l).sdata?.maxShockwaves)).toEqual([5, 6, 7, 9]);
    expect(cry.parts![1]!.cmods).toContainEqual({ n: 'EnemyHeavyStunBuildup', t: 'MORE', v: 100 });
    for (const skill of [gem('moltencrash').parts![1]!, gem('starbornonslaught'), gem('volcanicfissure')]) {
      expect(skill.sdata?.aftershockDamage).toBe(-40);
    }
    expect(gem('detonate').gtype).toBe('Spell');
    expect(gem('streamlinedroundssupport').st).not.toContain('60% less Damage');
    expect(gem('streamlinedroundssupport').sdata?.manaMultiplier).toBeUndefined();
    for (const id of ['parry', 'shieldthrow']) expect(gem(id).wreq).toBe('Buckler, Targe');
    for (const id of ['shieldwall', 'shieldcharge', 'resonatingshield', 'fortifyingcry', 'shieldblock']) {
      expect(gem(id).wreq).toBe('Armoured Shield');
    }
  });
});

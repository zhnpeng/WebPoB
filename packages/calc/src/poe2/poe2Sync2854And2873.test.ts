import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type Item } from '@webpob/core';
import { createEmptyBuild, instantiateUniqueItem, registerGemsData, type CompactUniqueEntry } from '@webpob/data';
import { discoverGrantedSkills } from '../grantedSkills.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { applyPoolConversionsAndKeystones, evaluatePreStatBuildEnablingUniques } from '../uniqueMechanicsRuntime.js';
import { evaluatePoe2Guard } from './poe2GuardAndFlasks.js';

const read = (name: string) => JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/' + name, import.meta.url), 'utf8'));
const uniques: CompactUniqueEntry[] = read('poe2-uniques.json').uniques;
const unique = (name: string, version?: string) =>
  instantiateUniqueItem('poe2', uniques.find(u => u.en === name)!, 0, version);
const parse = (line: string) => parseModLine(line, 'Item', { game: 'poe2' });
beforeAll(() => registerGemsData('poe2', read('poe2-gems.json')));

describe('PoE 2 1.0 unique grants and Bloodmarked modifiers', () => {
  it.each([
    ['Grasp of Undeath', ['ManaDrainPlayer', 'RaiseHuskPlayer']],
    ['Shattered Moon', ['ArohonguiBloodMoonPlayer', 'TriggeredBloodMoonCrystalPlayer']],
    ['Penance', ['GravenStakesAmmoPlayer']],
    ['Thunderstep', ['TriggeredThunderousImpactPlayer']],
  ] as const)('resolves %s grants to registered skills', (name, ids) => {
    const build = createEmptyBuild('poe2');
    const item = unique(name);
    build.items[item.id] = item;
    build.equipped[name === 'Thunderstep' ? 'Boots' : 'Weapon 1'] = item.id;
    const grants = discoverGrantedSkills(build);
    for (const id of ids) expect(grants.find(g => g.skillIdAttr === id)?.gem?.id).toMatch(/^poe2_/);
  });

  it('counts distinct active equipped affixes, excluding enchants and inactive variants', () => {
    const db = new ModDB();
    const jewel = unique("Pale Sovereign's Demand");
    for (const line of jewel.explicits) db.addMods(parse(line));
    const gear = (id: string, tags: string): Item => ({
      id, name: id, baseName: 'Gold Ring', slotType: 'Ring 1', quality: 0, rarity: 'RARE',
      variant: 1, implicits: [], explicits: ['{variant:2}{tags:speed}Inactive'],
      modLines: [
        { line: 'A', bucket: 'implicit', modTags: tags.split(',') },
        { line: 'B', bucket: 'explicit', modTags: tags.split(',') },
        { line: 'C', bucket: 'enchant', modTags: ['speed'] },
      ],
    });
    const apply = (items: Item[]) => evaluatePreStatBuildEnablingUniques({
      game: 'poe2', db, socketedJewels: [jewel], equippedItems: items.map(item => ({ item, slot: item.name })),
    });
    const a = gear('A', 'speed,critical');
    const b = gear('B', 'critical');
    apply([a, b]);
    expect(db.sum('INC', 'MovementSpeed')).toBe(0);
    expect(db.sum('INC', 'CritDamageBonusInc')).toBe(0);
    apply([a, b, gear('C', 'speed,critical')]);
    expect(db.sum('INC', 'MovementSpeed')).toBe(2);
    expect(db.sum('INC', 'CritDamageBonusInc')).toBe(15);
    expect(parse('Grants Greater Molten Affinity')).toContainEqual(expect.objectContaining({
      tags: expect.arrayContaining([{ type: 'MultiplierThreshold', var: 'AffinityItemfire', threshold: 7 }]),
    }));
  });

  it('retains attack, hit, spell, physical and Strike restrictions', () => {
    expect(parse('Opening Blows Leech 30% of Physical Attack Damage as Life')[0]).toMatchObject({
      name: 'PhysicalDamageLifeLeech', value: 30, flags: ModFlag.Attack, keywordFlags: KeywordFlag.Hit,
      tags: [{ type: 'Condition', var: 'OpeningBlow' }],
    });
    expect(parse('Physical Spell Hits inflict Bleeding')[0]).toMatchObject({
      name: 'BleedChance', value: 100, flags: ModFlag.Spell | ModFlag.Hit, tags: [{ type: 'SkillType', skillType: 'Physical' }],
    });
    expect(parse('Always Poison on Hit with Attacks')[0]).toMatchObject({ name: 'PoisonChance', value: 100, keywordFlags: KeywordFlag.Attack });
    const poe1 = parseModLine('Critical Strikes have Culling Strike', 'Item', { game: 'poe1' });
    expect(poe1.map(m => m.name)).toEqual(['CriticalCullPercent', 'CritCanCull']);
    expect(poe1.some(m => m.tags?.length)).toBe(false);
    expect(parse('Critical Strikes have Culling Strike')[0]).toMatchObject({ name: 'CritCanCull', tags: [{ type: 'SkillType', skillType: 'Strike' }] });
  });

  it.each([undefined, 'Pre 1.0.0'])('converts Ward to Guard at flask expiry (%s)', version => {
    const db = new ModDB();
    db.addMods(parse('+200 to maximum Runic Ward'));
    const item = unique("Olroth's Resolve", version);
    for (const line of item.explicits) db.addMods(parse(line));
    applyPoolConversionsAndKeystones({ game: 'poe2', db });
    expect(db.sum('BASE', 'WardLossOnFlaskEnd')).toBe(version ? 0 : 50);
    expect(db.sum('BASE', 'GuardDuration')).toBe(10);
    expect(evaluatePoe2Guard(createEmptyBuild('poe2'), db, 500, 0).guardPool).toBe(200);
    expect(parse('Excess Life Recovery added as Guard for 20 seconds')[0]?.name).toBe('GuardFromLifeFlaskRecovery');
  });
});

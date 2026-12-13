import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, EquipmentSlotId, Item } from '@webpob/core';
import {
  createEmptyBuild, getBaseItemStats, registerBaseItems, registerGemsData,
  type CompactBaseItemsPayload, type CompactGemsPayload,
} from '@webpob/data';
import { discoverGrantedSkills, reconcileGrantedSkillGroups } from '../grantedSkills.js';
import { calculateBuild } from '../engine.js';

const dataRoot = new URL('../../../../apps/web/public/data/', import.meta.url);
const read = (name: string) => JSON.parse(readFileSync(new URL(name, dataRoot), 'utf8'));

beforeAll(() => {
  registerBaseItems(read('poe2-bases.json') as CompactBaseItemsPayload);
  registerGemsData('poe2', read('poe2-gems.json') as CompactGemsPayload);
});

function equippedBuild(baseName: string, game: Build['game'] = 'poe2'): Build {
  const build = createEmptyBuild(game);
  build.skills = [];
  const slot: EquipmentSlotId = /Shield|Targe|Defender/.test(baseName) ? 'Weapon 2' : 'Weapon 1';
  const stats = getBaseItemStats(baseName, 0, game);
  const item: Item = {
    id: 'legacy_item', name: baseName, baseName, rarity: 'RARE', slotType: slot,
    quality: 0, implicits: [], explicits: [], weaponStats: stats?.weapon, armourStats: stats?.armour,
  };
  build.items = { [item.id]: item };
  build.equipped = { [slot]: item.id };
  return build;
}

const legacyBases = [
  ['Basket Trap', ['Shrapnel Trap']],
  ['Conduit Trap', ['Shrapnel Trap', 'Conduit']],
  ['Urn Trap', ['Shrapnel Trap', 'Release Toxins']],
  ['Shortsword', ['Parry']],
  ['Parrying Dagger', ['Parry']],
  ['Hardwood Targe', ['Parry']],
  ['Splintered Tower Shield', ['Raise Shield']],
] as const;

describe('PoE 2 base granted skills on legacy items', () => {
  it.each(legacyBases)('%s discovers the innate grants when item implicits are absent', (baseName, skills) => {
    const build = equippedBuild(baseName);
    const grants = discoverGrantedSkills(build);
    expect(grants.map(grant => grant.skillNameRaw)).toEqual(skills);
    for (const grant of grants) {
      expect(grant.level).toBe(20);
      expect(grant.gem?.name.en).toBe(grant.skillNameRaw);
      expect(grant.sourceKind).toBe('item');
      expect(grant.weaponSets).toEqual([1]);
    }

    // The linker's groups must survive reconciliation and resolve in the calculation engine.
    build.skills = grants.map((grant, index) => ({
      id: `sg_grant_base_${index}`, label: grant.skillNameRaw, enabled: true,
      slot: grant.slot, source: grant.sourceTag, weaponSets: grant.weaponSets,
      gems: [{
        instanceId: `grant_gem_${index}`, gemId: grant.gem!.id,
        level: grant.level, quality: 0, enabled: true, fromItem: true,
      }],
    }));
    const reconciled = reconcileGrantedSkillGroups(build);
    expect(reconciled.skills).toHaveLength(skills.length);
    for (const group of reconciled.skills) {
      reconciled.mainSkillGroupId = group.id;
      expect(calculateBuild(reconciled).offence.mainSkillName.en).toBe(group.label);
    }
  });

  it.each(['implicits', 'explicits'] as const)('keeps item %s grants and their levels ahead of base fallbacks', field => {
    const build = equippedBuild('Shortsword');
    const item = build.items.legacy_item!;
    for (const [line, level] of [['Grants Skill: Parry', 20], ['Grants Skill: Level 18 Parry', 18]] as const) {
      item[field] = [line];
      expect(discoverGrantedSkills(build)).toMatchObject([{ skillNameRaw: 'Parry', level }]);
      expect(discoverGrantedSkills(build)).toHaveLength(1);
    }
  });

  it('normalizes literal newlines in item lines and does not duplicate secondary range skills', () => {
    const build = equippedBuild('Conduit Trap');
    build.items.legacy_item!.implicits = ['Grants Skill: Level 12 Shrapnel Trap\\nGrants Skill: Level (1-15) Conduit'];
    expect(discoverGrantedSkills(build).map(({ skillNameRaw, level }) => [skillNameRaw, level]))
      .toEqual([['Shrapnel Trap', 12], ['Conduit', 15]]);
  });

  it.each([['Bone Wand', 'Bone Blast'], ['Chiming Staff', 'Sigil of Power']])(
    '%s resolves its range-template %s skill at maximum level', (baseName, skillNameRaw) => {
      const grants = discoverGrantedSkills(equippedBuild(baseName!));
      expect(grants).toHaveLength(1);
      expect(grants[0]).toMatchObject({ skillNameRaw, level: 20, gem: { name: { en: skillNameRaw } } });
    },
  );

  it('retains innate skills when corruption replaces the item implicit', () => {
    const build = equippedBuild('Hardwood Targe');
    build.items.legacy_item!.corrupted = true;
    build.items.legacy_item!.implicits = ['+10 to maximum Life'];
    expect(discoverGrantedSkills(build).map(grant => grant.skillNameRaw)).toEqual(['Parry']);
  });

  it('does not activate unselected base skill variants', () => {
    const build = equippedBuild('Absent Amulet');
    expect(discoverGrantedSkills(build)).toEqual([]);
    build.items.legacy_item!.selectedVariant = 5;
    expect(discoverGrantedSkills(build).map(grant => grant.skillNameRaw)).toEqual(['Archmage']);
  });

  it('respects inactive weapon sets for base grants', () => {
    const build = equippedBuild('Basket Trap');
    build.activeWeaponSet = 2;
    expect(discoverGrantedSkills(build)).toEqual([]);
    expect(discoverGrantedSkills(build, { includeInactive: true }).map(grant => grant.skillNameRaw))
      .toEqual(['Shrapnel Trap']);
  });

  it('keeps PoE 1 free of PoE 2 base fallbacks and preserves explicit numeric and trigger grants', () => {
    const build = equippedBuild('Shortsword', 'poe1');
    expect(discoverGrantedSkills(build)).toEqual([]);
    build.items.legacy_item!.implicits = ['Grants Skill: Level 18 Fireball'];
    build.items.legacy_item!.explicits = ['Triggers Level 10 Arc when you Block'];
    expect(discoverGrantedSkills(build).map(({ skillNameRaw, level }) => [skillNameRaw, level]))
      .toEqual([['Fireball', 18], ['Arc', 10]]);
  });
});

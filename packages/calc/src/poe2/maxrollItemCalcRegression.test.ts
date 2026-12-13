import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { hydrateCompactTree, registerBaseItems, registerGemsData, registerTreeData } from '@webpob/data';
import { buildToPobXml, parseMaxrollPoe2Planner, xmlToBuild } from '@webpob/codec';
import { calculateBuild } from '../engine.js';
import { discoverGrantedSkills, reconcileGrantedSkillGroups } from '../grantedSkills.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { countItemSockets } from './uniqueMechanicsPoe2.js';

beforeAll(() => {
  const basesPath = new URL('../../../../apps/web/public/data/poe2-bases.json', import.meta.url);
  const treePath = new URL('../../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url);
  const gemsPath = new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url);
  registerBaseItems(JSON.parse(fs.readFileSync(basesPath, 'utf8')));
  registerTreeData(hydrateCompactTree(JSON.parse(fs.readFileSync(treePath, 'utf8'))));
  registerGemsData('poe2', JSON.parse(fs.readFileSync(gemsPath, 'utf8')));
});

describe('Maxroll PoE 2 Planner item calculation regressions', () => {
  it('resolves Rattling Sceptre properties.spirit=150 to exactly +150 Spirit directly and after PoB XML round-trip', () => {
    const build = parseMaxrollPoe2Planner(
      {
        id: 'sceptre_spirit',
        name: 'Sceptre Spirit Test',
        data: JSON.stringify({
          activeProfile: 0,
          profiles: [
            {
              name: 'Main',
              class: 'IntFour',
              level: 50,
              equipment: { active: 0, variants: [{ name: 'Set 1', items: { Offhand: 's1' } }] },
              skills: { active: 0, steps: [{ name: 'Default', skills: [] }] },
              passives: { active: 0, variants: [{ name: 'Step 1', history: [] }] },
            },
          ],
          items: {
            s1: {
              base: 'Metadata/Items/Weapons/OneHandWeapons/Sceptres/FourSceptre2',
              rarity: 'rare',
              properties: { spirit: 150 },
              stats: { explicit: { 'local_spirit_+%': 50 } },
            },
          },
        }),
      },
      {
        resolvers: {
          resolveBaseName: () => 'Rattling Sceptre',
          formatStats: (stats) => (stats?.['local_spirit_+%'] ? [`${stats['local_spirit_+%']}% increased Spirit`] : []),
        },
      },
    );

    const directItem = build.items[build.equipped['Weapon 2']!]!;
    const directResolved = resolveItemEffectiveStats(directItem, 'poe2');
    const directSpiritLines = [...directResolved.globalImplicits, ...directResolved.globalExplicits].filter((line) =>
      /to Spirit$/i.test(line),
    );
    expect(directSpiritLines).toEqual(['+150 to Spirit']);

    const roundTripped = xmlToBuild(buildToPobXml(build));
    const rtItem = roundTripped.items[roundTripped.equipped['Weapon 2']!]!;
    const rtResolved = resolveItemEffectiveStats(rtItem, 'poe2');
    const rtSpiritLines = [...rtResolved.globalImplicits, ...rtResolved.globalExplicits].filter((line) =>
      /to Spirit$/i.test(line),
    );
    expect(rtSpiritLines).toEqual(['+150 to Spirit']);
  });

  it('preserves local added elemental weapon damage on precomputed weapons directly and after XML round-trip', () => {
    const build = parseMaxrollPoe2Planner(
      {
        id: 'precomputed_ele',
        name: 'Precomputed Ele Test',
        data: JSON.stringify({
          activeProfile: 0,
          profiles: [
            {
              name: 'Main',
              class: 'StrDexFour',
              level: 50,
              equipment: { active: 0, variants: [{ name: 'Set 1', items: { Weapon: 'w1' } }] },
              skills: { active: 0, steps: [{ name: 'Default', skills: [] }] },
              passives: { active: 0, variants: [{ name: 'Step 1', history: [] }] },
            },
          ],
          items: {
            w1: {
              base: 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword8',
              rarity: 'rare',
              properties: { physicalMin: 100, physicalMax: 150, critChance: 6, attacksPerSecond: 1.4 },
              stats: {
                explicit: {
                  local_minimum_added_fire_damage: 30,
                  local_maximum_added_fire_damage: 50,
                },
              },
            },
          },
        }),
      },
      {
        resolvers: {
          resolveBaseName: () => 'Saw Blade',
          formatStats: (stats) =>
            stats?.local_minimum_added_fire_damage
              ? [`Adds ${stats.local_minimum_added_fire_damage} to ${stats.local_maximum_added_fire_damage} Fire Damage`]
              : [],
        },
      },
    );

    const directItem = build.items[build.equipped['Weapon 1']!]!;
    const directResolved = resolveItemEffectiveStats(directItem, 'poe2');
    expect(directResolved.weaponStats?.elementalDamage).toEqual({ Fire: [30, 50] });
    expect(directResolved.globalExplicits).not.toContain('Adds 30 to 50 Fire Damage');

    const roundTripped = xmlToBuild(buildToPobXml(build));
    const rtItem = roundTripped.items[roundTripped.equipped['Weapon 1']!]!;
    const rtResolved = resolveItemEffectiveStats(rtItem, 'poe2');
    expect(rtResolved.weaponStats?.elementalDamage).toEqual({ Fire: [30, 50] });
  });

  it('preserves property-only Fire/Cold/Lightning/Chaos weapon damage through PoE 2 XML recomputation with shipped bases registered', () => {
    const build = parseMaxrollPoe2Planner(
      {
        id: 'prop_only_ele',
        name: 'Property-Only Ele Test',
        data: JSON.stringify({
          activeProfile: 0,
          profiles: [
            {
              name: 'Main',
              class: 'StrDexFour',
              level: 50,
              equipment: { active: 0, variants: [{ name: 'Set 1', items: { Weapon: 'w1' } }] },
              skills: { active: 0, steps: [{ name: 'Default', skills: [] }] },
              passives: { active: 0, variants: [{ name: 'Step 1', history: [] }] },
            },
          ],
          items: {
            w1: {
              base: 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword8',
              rarity: 'rare',
              properties: {
                physicalMin: 100,
                physicalMax: 150,
                fireMin: 30,
                fireMax: 50,
                coldMin: 12,
                coldMax: 24,
                lightningMin: 5,
                lightningMax: 65,
                chaosMin: 8,
                chaosMax: 16,
              },
            },
          },
        }),
      },
      {
        resolvers: {
          resolveBaseName: () => 'Saw Blade',
          formatStats: () => [],
        },
      },
    );

    const expectedEle = {
      Fire: [30, 50],
      Cold: [12, 24],
      Lightning: [5, 65],
      Chaos: [8, 16],
    };

    const directItem = build.items[build.equipped['Weapon 1']!]!;
    const directResolved = resolveItemEffectiveStats(directItem, 'poe2');
    expect(directResolved.weaponStats?.elementalDamage).toEqual(expectedEle);
    expect(directResolved.globalExplicits).toEqual([]);

    const roundTripped = xmlToBuild(buildToPobXml(build));
    const rtItem = roundTripped.items[roundTripped.equipped['Weapon 1']!]!;
    expect(rtItem.localStatsPrecomputed).toBe(false);
    const rtResolved = resolveItemEffectiveStats(rtItem, 'poe2');
    expect(rtResolved.weaponStats?.elementalDamage).toEqual(expectedEle);
    expect(rtResolved.globalExplicits).toEqual([]);
  });

  it('preserves property-only physical, crit, and attack speed deltas across XML round-trip', () => {
    const build = parseMaxrollPoe2Planner(
      {
        data: JSON.stringify({
          activeProfile: 0,
          profiles: [
            {
              name: 'Weapon',
              class: 'Duelist',
              ascendancy: 'Knight',
              level: 90,
              equipment: { active: 0, variants: [{ name: 'Set 1', items: { Weapon: 'w1' } }] },
              skills: { step: 0, steps: [{ name: 'Default', skills: [] }] },
              passives: { active: 0, variants: [{ name: 'Step 1', history: [] }] },
            },
          ],
          items: {
            w1: {
              base: 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword8',
              rarity: 'rare',
              properties: {
                physicalMin: 100,
                physicalMax: 150,
                critChance: 6,
                attacksPerSecond: 1.4,
              },
            },
          },
        }),
      },
      {
        resolvers: {
          resolveBaseName: () => 'Saw Blade',
          formatStats: () => [],
        },
      },
    );

    const directItem = build.items[build.equipped['Weapon 1']!]!;
    const directResolved = resolveItemEffectiveStats(directItem, 'poe2');
    expect(directResolved.weaponStats?.physicalMin).toBe(100);
    expect(directResolved.weaponStats?.physicalMax).toBe(150);
    expect(directResolved.weaponStats?.critChance).toBe(6);
    expect(directResolved.weaponStats?.attacksPerSecond).toBe(1.4);
    expect(directResolved.globalExplicits).toEqual([]);

    const roundTripped = xmlToBuild(buildToPobXml(build));
    const rtItem = roundTripped.items[roundTripped.equipped['Weapon 1']!]!;
    expect(rtItem.localStatsPrecomputed).toBe(false);
    const rtResolved = resolveItemEffectiveStats(rtItem, 'poe2');
    expect(rtResolved.weaponStats?.physicalMin).toBe(100);
    expect(rtResolved.weaponStats?.physicalMax).toBe(150);
    expect(rtResolved.weaponStats?.critChance).toBe(6);
    expect(rtResolved.weaponStats?.attacksPerSecond).toBe(1.4);
    expect(rtResolved.globalExplicits).toEqual([]);
  });

  it('auto-links Knight Esteemed Mentor Summon Squire and reconciles cleanly when unallocated', () => {
    const build = parseMaxrollPoe2Planner({
      id: 'knight_squire_reconcile',
      name: 'Knight Squire Reconcile',
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [{
          name: 'Act 2',
          class: 'StrDexFour',
          ascendancy: 'Duelist2',
          level: 40,
          passives: { active: 0, variants: [{ name: 'Step 1', history: [15395, 52006] }] },
          skills: {
            active: 0,
            steps: [{
              name: 'Default',
              skills: [{ gems: [{ id: 'Metadata/Items/Gems/SkillGemBloodiedBlade', level: 12 }] }],
            }],
          },
          equipment: { active: 0, variants: [{ name: 'Set 1', items: {} }] },
        }],
        items: {},
      }),
    });

    const squireGroup = build.skills.find(group => group.gems.some(g => g.gemId === 'poe2_summonsquire'));
    expect(squireGroup?.id).toBe('sg_grant_maxroll_skills_0_0');
    expect(squireGroup?.source).toBe('Ascendancy:Esteemed Mentor');

    const grants = discoverGrantedSkills(build);
    const squireGrant = grants.find(g => g.gem?.id === 'poe2_summonsquire');
    expect(squireGrant?.alreadyLinkedGroupId).toBe(squireGroup?.id);

    const unallocated = reconcileGrantedSkillGroups({
      ...build,
      tree: {
        ...build.tree,
        allocatedNodeIds: build.tree.allocatedNodeIds.filter(id => id !== 52006),
      },
    });
    expect(unallocated.skills.some(group => group.gems.some(g => g.gemId === 'poe2_summonsquire'))).toBe(false);
  });

  it('auto-links canonical Abyssal Lich node 2516 (Steward of Kulemak -> Abyssal Apparition) while keeping regular Lich clean', () => {
    const abyssal = parseMaxrollPoe2Planner({
      id: 'abyssal_lich_2516',
      name: 'Abyssal Lich Canonical 2516',
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [{
          name: 'Endgame',
          ascendancy: 'Witch3b',
          level: 90,
          passives: { active: 0, variants: [{ name: 'Main', history: [2516] }] },
          skills: { step: 0, steps: [{ name: 'Main', skills: [] }] },
          equipment: { active: 0, variants: [{ name: 'Main', items: {} }] },
        }],
        items: {},
      }),
    });
    expect(abyssal.classId).toBe('Witch');
    expect(abyssal.ascendancyId).toBe('Abyssal Lich');
    const apparition = abyssal.skills.find(group => group.gems.some(g => g.gemId === 'poe2_triggeredabyssalapparition'));
    expect(apparition).toMatchObject({
      source: 'Ascendancy:Steward of Kulemak',
      weaponSets: [1, 2, 3],
    });
    const rtAbyssal = xmlToBuild(buildToPobXml(abyssal));
    expect(rtAbyssal.skills.some(group => group.gems.some(g => g.gemId === 'poe2_triggeredabyssalapparition'))).toBe(true);

    const regularLich = parseMaxrollPoe2Planner({
      id: 'regular_lich_2516',
      name: 'Regular Lich 2516',
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [{
          name: 'Endgame',
          ascendancy: 'Witch3',
          level: 90,
          passives: { active: 0, variants: [{ name: 'Main', history: [2516] }] },
          skills: { step: 0, steps: [{ name: 'Main', skills: [] }] },
          equipment: { active: 0, variants: [{ name: 'Main', items: {} }] },
        }],
        items: {},
      }),
    });
    expect(regularLich.skills.some(group => group.gems.some(g => g.gemId === 'poe2_triggeredabyssalapparition'))).toBe(false);
  });

  it('derives ascendancy grants from the active tree even when tree and skill variant counts match with differing active indices', () => {
    const activeTreeHasGrant = parseMaxrollPoe2Planner({
      id: 'indep_active_1_step_0',
      name: 'Independent Active Tree With Grant',
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [{
          name: 'Main',
          ascendancy: 'Knight',
          level: 90,
          passives: {
            active: 1,
            variants: [
              { name: 'No squire', history: [] },
              { name: 'Has squire', history: [15395, 52006] },
            ],
          },
          skills: {
            step: 0,
            steps: [{ name: 'Current skills', skills: [] }, { name: 'Alternative skills', skills: [] }],
          },
          equipment: { active: 0, variants: [{ name: 'Main', items: {} }] },
        }],
        items: {},
      }),
    });
    expect(activeTreeHasGrant.activeTreeSpecIndex).toBe(1);
    expect(activeTreeHasGrant.activeSkillSetIndex).toBe(0);
    expect(activeTreeHasGrant.skills.some(group => group.gems.some(g => g.gemId === 'poe2_summonsquire'))).toBe(true);
    const rtWithGrant = xmlToBuild(buildToPobXml(activeTreeHasGrant));
    expect(rtWithGrant.skills.some(group => group.gems.some(g => g.gemId === 'poe2_summonsquire'))).toBe(true);

    const activeTreeNoGrant = parseMaxrollPoe2Planner({
      id: 'indep_active_0_step_1',
      name: 'Independent Active Tree Without Grant',
      data: JSON.stringify({
        activeProfile: 0,
        profiles: [{
          name: 'Main',
          ascendancy: 'Knight',
          level: 90,
          passives: {
            active: 0,
            variants: [
              { name: 'No squire', history: [] },
              { name: 'Has squire', history: [15395, 52006] },
            ],
          },
          skills: {
            step: 1,
            steps: [{ name: 'Old skills', skills: [] }, { name: 'Current skills', skills: [] }],
          },
          equipment: { active: 0, variants: [{ name: 'Main', items: {} }] },
        }],
        items: {},
      }),
    });
    expect(activeTreeNoGrant.activeTreeSpecIndex).toBe(0);
    expect(activeTreeNoGrant.activeSkillSetIndex).toBe(1);
    expect(activeTreeNoGrant.skills.some(group => group.gems.some(g => g.gemId === 'poe2_summonsquire'))).toBe(false);
  });

  it('preserves empty socket counts for per-empty-socket calc and XML round-trip on Maxroll items', () => {
    const buildWithEmpty = parseMaxrollPoe2Planner(
      {
        id: 'empty_socket_calc',
        name: 'Empty Socket Calc',
        data: JSON.stringify({
          activeProfile: 0,
          profiles: [{
            name: 'Main',
            class: 'Monk',
            ascendancy: 'Monk1',
            level: 90,
            passives: { active: 0, variants: [{ name: 'Main', history: [] }] },
            skills: { step: 0, steps: [{ name: 'Main', skills: [] }] },
            equipment: { active: 0, variants: [{ name: 'Main', items: { BodyArmour: 'body1' } }] },
          }],
          items: {
            body1: {
              base: 'Metadata/Items/Armours/BodyArmours/BodyInt1',
              rarity: 'rare',
              name: 'Hollow Socket Garb',
              sockets: ['Metadata/Items/SoulCores/SoulCoreCold', null, ''],
              stats: { explicit: { synthetic_empty_life: 50 } },
            },
          },
        }),
      },
      {
        resolvers: {
          resolveBaseName: (p) => (p.includes('SoulCoreCold') ? 'Iron Rune' : 'Tattered Robe'),
          formatStats: (stats) => (stats?.synthetic_empty_life ? ['+50 to maximum Life per Empty Socket'] : []),
        },
      },
    );

    const directItem = buildWithEmpty.items[buildWithEmpty.equipped['Body Armour']!]!;
    expect(countItemSockets(directItem)).toEqual({ totalSockets: 3, filledSockets: 1, emptySockets: 2 });

    const baselineBuild = {
      ...buildWithEmpty,
      items: {
        ...buildWithEmpty.items,
        [directItem.id]: { ...directItem, sockets: 'S', socketCount: 1, filledSocketCount: 1 },
      },
    };
    const directLifeDelta = calculateBuild(buildWithEmpty).defence.life - calculateBuild(baselineBuild).defence.life;
    expect(directLifeDelta).toBe(105);

    const roundTripped = xmlToBuild(buildToPobXml(buildWithEmpty));
    const rtItem = roundTripped.items[roundTripped.equipped['Body Armour']!]!;
    expect(countItemSockets(rtItem)).toEqual({ totalSockets: 3, filledSockets: 1, emptySockets: 2 });
    const rtLifeDelta = calculateBuild(roundTripped).defence.life - calculateBuild(baselineBuild).defence.life;
    expect(rtLifeDelta).toBe(105);
  });
});

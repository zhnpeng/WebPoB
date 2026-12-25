import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as data from '@webpob/data';
import type { Build, SkillGroup } from '@webpob/core';
import {
  getTreeForGame, hydrateCompactTree, registerBaseItems, registerClassesData,
  registerGemsData, registerTreeData, setLatestTreeVersion,
} from '@webpob/data';
type DiscoverGrantedSkills = (build: Build, opts?: { includeInactive?: boolean }) => Array<{
  skillNameRaw: string; skillIdAttr?: string; alreadyLinkedGroupId?: string; level: number;
}>;
let discoverGrantedSkills: DiscoverGrantedSkills;
import {
  parseCharacterJsonToBuild, parseCharacterJsonToBuildWithDiagnostics, reconcileCharacterImportSkills,
  type GggRawItem, type GggPassiveSkillsResponse,
} from '../characterImporter.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';
import { parseWeGamePoe2Build } from './wegameImporter.js';

const read = (name: string) => JSON.parse(readFileSync(
  new URL(`../../../../apps/web/public/data/${name}`, import.meta.url), 'utf8',
));
beforeAll(async () => {
  // Load the cross-package integration subject at runtime so codec's declaration
  // build does not emit the calculation engine into the codec output directory.
  ({ discoverGrantedSkills } = await vi.importActual<{ discoverGrantedSkills: DiscoverGrantedSkills }>(
    '../../../calc/src/grantedSkills.js',
  ));
  registerBaseItems(read('poe2-bases.json'));
  registerGemsData('poe2', read('poe2-gems.json'));
  registerClassesData('poe2', read('poe2-classes.json'));
  registerTreeData(hydrateCompactTree(read('poe2-tree-1_0.json')));
  setLatestTreeVersion('poe2', '1_0');
});

const item = (baseType: string, inventoryId: string, id = inventoryId): GggRawItem => ({ baseType, inventoryId, id });
const skill = (typeLine: string, requirement?: string, supported = false): GggRawItem => ({
  baseType: 'Uncut Skill Gem', typeLine,
  ...(requirement ? { weaponRequirements: [{ values: [[requirement]] }] } : {}),
  ...(supported ? { socketedItems: [{ baseType: 'Minion Pact I', support: true }] } : {}),
});
const equipment = [item('Glass Shank', 'Weapon'), item('Parrying Dagger', 'Offhand'), item('Balanced Longsword', 'Weapon2')];
const character = (skills: GggRawItem[], gear = equipment, passives: GggPassiveSkillsResponse = {}, className = 'Warrior') =>
  parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { character: { class: className, level: 90, equipment: gear, skills, passives } } });
const parry = (build: Build, id: string) => build.skills.find(group => group.gems[0]?.skillIdAttr === id)!;
const roundTrip = (build: Build) => xmlToBuild(buildToPobXml(build));
const summary = (group: SkillGroup) => ({
  slot: group.slot, weaponSets: group.weaponSets, source: group.source, enabled: group.enabled,
  gems: group.gems.map(gem => ({ gemId: gem.gemId, skillIdAttr: gem.skillIdAttr, enabled: gem.enabled, fromItem: gem.fromItem })),
});

describe('sync43 equipment skill import (#2761)', () => {
  it.each([false, true])('binds supported Dagger Parry by requirements (reversed=%s)', reversed => {
    const skills = [skill('Parry', 'Dagger', true), skill('Parry', '[Sword|Two Hand Sword]')];
    const build = character(reversed ? skills.reverse() : skills);
    expect(build.skills).toHaveLength(2);
    const dagger = parry(build, 'ParryDaggerPlayer');
    expect(dagger).toMatchObject({ slot: 'Weapon 2', weaponSets: [1], source: 'Item:Weapon 2:Parrying Dagger' });
    expect(dagger.gems[0]).toMatchObject({ gemId: 'poe2_parry', skillIdAttr: 'ParryDaggerPlayer', fromItem: true });
    expect(dagger.gems[1]?.gemId).toBe('poe2_minionpactsupport');
    const sword = parry(build, 'ParrySwordTwoHandPlayer');
    expect(sword).toMatchObject({ slot: 'Weapon 1 Swap', weaponSets: [2], source: 'Item:Weapon 1 Swap:Balanced Longsword' });
    expect(sword.gems).toHaveLength(1);
    const xml = buildToPobXml(build);
    expect(xml).toContain('skillId="ParryDaggerPlayer"');
    expect(xml).toContain('skillId="ParrySwordTwoHandPlayer"');
    const restored = xmlToBuild(xml);
    expect(summary(parry(restored, 'ParryDaggerPlayer'))).toEqual(summary(dagger));
    expect(summary(parry(restored, 'ParrySwordTwoHandPlayer'))).toEqual(summary(sword));
    expect(discoverGrantedSkills(restored, { includeInactive: true }).every(grant => grant.alreadyLinkedGroupId)).toBe(true);
  });

  it('reserves exact requirements before consuming an unrestricted same-name entry', () => {
    const build = character([skill('Parry'), skill('Parry', 'Dagger', true)]);
    expect(parry(build, 'ParryDaggerPlayer').gems).toHaveLength(2);
    expect(parry(build, 'ParrySwordTwoHandPlayer').gems).toHaveLength(1);
  });

  it('preserves disabled groups, supports, support toggles and main selection on reversed reimport', () => {
    const daggerSkill = skill('Parry', 'Dagger', true);
    const swordSkill = skill('Parry', 'Two Hand Sword');
    const original = character([daggerSkill, swordSkill]);
    const dagger = parry(original, 'ParryDaggerPlayer');
    dagger.enabled = false;
    dagger.gems[1]!.enabled = false;
    original.mainSkillGroupId = dagger.id;
    const incoming = character([swordSkill, skill('Parry', 'Dagger')]);
    const merged = reconcileCharacterImportSkills(incoming, original);
    expect(parry(merged, 'ParryDaggerPlayer')).toMatchObject({ id: dagger.id, enabled: false });
    expect(parry(merged, 'ParryDaggerPlayer').gems[1]).toMatchObject({ gemId: dagger.gems[1]!.gemId, enabled: false });
    expect(merged.mainSkillGroupId).toBe(dagger.id);
    const restored = roundTrip(merged);
    expect(summary(parry(restored, 'ParryDaggerPlayer'))).toEqual(summary(parry(merged, 'ParryDaggerPlayer')));
    expect(restored.skills.find(g => g.id === restored.mainSkillGroupId)?.gems[0]?.skillIdAttr).toBe('ParryDaggerPlayer');
  });

  it('uses deterministic main selection and prefers offensive skills over supported utility skills', () => {
    for (const list of [[skill('Parry', 'Dagger'), skill('Parry', 'Two Hand Sword')],
      [skill('Parry', 'Two Hand Sword'), skill('Parry', 'Dagger')]]) {
      const build = character(list);
      expect(build.skills.find(g => g.id === build.mainSkillGroupId)?.gems[0]?.skillIdAttr).toBe('ParryDaggerPlayer');
    }
    const build = character([skill('Parry', 'Dagger', true), skill('Spark')]);
    expect(build.skills.find(g => g.id === build.mainSkillGroupId)?.gems[0]?.gemId).toBe('poe2_spark');
  });

  it.each([
    ['Mace Strike', 'Ironwood Greathammer', 'Wooden Club', 'One Hand Mace', 'Melee1HMacePlayer', 'Melee2HMacePlayer'],
    ['Spear Stab', 'Hardwood Spear', 'Hardwood Spear', 'Spear', 'MeleeSpearPlayer', 'MeleeSpearOffHandPlayer'],
  ])('resolves %s against weapon pairs across sets', (name, main, swap, required, firstId, secondId) => {
    const gear = [item(main!, 'Weapon'), item(swap!, 'Weapon2')];
    if (name === 'Spear Stab') gear.push(item('Leather Buckler', 'Offhand'));
    const build = character([skill(name!, required, true), skill(name!)], gear);
    // Identical Spear requirements reserve the first set; the offhand determines the variant.
    const ids = build.skills.map(g => g.gems[0]?.skillIdAttr);
    expect(ids).toEqual(name === 'Spear Stab' ? [secondId, firstId] : [firstId, secondId]);
    expect(build.skills[0]?.gems).toHaveLength(2);
    if (name === 'Mace Strike') expect(build.skills[0]).toMatchObject({ slot: 'Weapon 1 Swap', weaponSets: [2] });
  });

  it('handles dual mace and third weapon set requirements', () => {
    const build = character([skill('Parry', 'Two Hand Sword'), skill('Mace Strike', 'One Hand Mace')], [
      item('Wooden Club', 'Weapon'), item('Wooden Club', 'Offhand'), item('Balanced Longsword', 'Weapon3'),
    ]);
    expect(parry(build, 'ParrySwordTwoHandPlayer')).toMatchObject({ slot: 'Weapon 1 Set 3', weaponSets: [3] });
    expect(parry(build, 'MeleeMaceMacePlayer')).toMatchObject({ slot: 'Weapon 1', weaponSets: [1] });
  });

  it.each([
    ['Leather Buckler', 'Offhand', 'Parry', 'ParryPlayer', 'poe2_parry'],
    ['Soaring Targe', 'Offhand', 'Parry', 'ParryPlayer', 'poe2_parry'],
    ['Shortsword', 'Offhand', 'Parry', 'ParrySwordPlayer', 'poe2_parry'],
    ['Splintered Tower Shield', 'Offhand', 'Raise Shield', 'ShieldBlockPlayer', 'poe2_shieldblock'],
    ['Hardwood Spear', 'Weapon', 'Spear Throw', 'SpearThrowPlayer', 'poe2_playerdefaultspearthrow'],
    ['Basket Trap', 'Weapon', 'Shrapnel Trap', 'ShrapnelTrapPlayer', 'poe2_shrapneltrap'],
  ])('imports and deduplicates %s %s %s', (base, inventory, name, id, gemId) => {
    const build = character([skill(name!, undefined, true)], [item(base!, inventory!)]);
    expect(build.skills[0]?.gems[0]).toMatchObject({ gemId, skillIdAttr: id, fromItem: true });
    const grants = discoverGrantedSkills(build);
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ skillIdAttr: id, alreadyLinkedGroupId: build.skills[0]!.id });
    const restored = roundTrip(build);
    expect(summary(restored.skills[0]!)).toEqual(summary(build.skills[0]!));
  });

  it.each(['Grants Skill: Level 12 Raise Shield', 'Grants Skill: Parry'])('deduplicates a custom level grant: %s', line => {
    const gear = { ...item('Soaring Targe', 'Offhand'), explicitMods: [line] };
    const name = line.includes('Raise Shield') ? 'Raise Shield' : 'Parry';
    const build = character([skill(name)], [gear]);
    const grants = discoverGrantedSkills(build);
    expect(grants).toHaveLength(1);
    expect(grants.find(g => g.skillNameRaw === name)).toMatchObject({ alreadyLinkedGroupId: build.skills[0]!.id,
      level: name === 'Raise Shield' ? 12 : 20 });
  });

  it('keeps distinct implicit and explicit shield skills on one custom item', () => {
    const gear = { ...item('Soaring Targe', 'Offhand'),
      implicitMods: ['Grants Skill: Parry'], explicitMods: ['Grants Skill: Level 12 Raise Shield'] };
    const build = character([skill('Parry'), skill('Raise Shield')], [gear]);
    const grants = discoverGrantedSkills(build);
    expect(grants).toHaveLength(2);
    expect(grants.every(grant => grant.alreadyLinkedGroupId)).toBe(true);
    expect(build.skills.map(g => g.gems[0]?.skillIdAttr)).toEqual(['ParryPlayer', 'ShieldBlockPlayer']);
  });

  it('suppresses shield Parry but preserves dagger and two-handed sword Parry', () => {
    const build = character([skill('Parry', 'Dagger'), skill('Parry', 'Two Hand Sword')]);
    const blocker = { ...build.items[build.equipped['Weapon 1']!]!, id: 'blocker', baseName: 'Iron Ring',
      name: 'Synthetic Blocker', implicits: [], explicits: ['Cannot use Shield Skills'] };
    build.items[blocker.id] = blocker;
    build.equipped['Ring 1'] = blocker.id;
    expect(discoverGrantedSkills(build, { includeInactive: true }).map(g => g.skillIdAttr))
      .toEqual(['ParryDaggerPlayer', 'ParrySwordTwoHandPlayer']);
    const shield = character([skill('Parry')], [item('Leather Buckler', 'Offhand')]);
    shield.items[blocker.id] = blocker;
    shield.equipped['Ring 1'] = blocker.id;
    expect(discoverGrantedSkills(shield)).toEqual([]);
  });

  it('offers dual-sword Parry once on the offhand', () => {
    const build = character([skill('Parry', 'One Hand Sword', true)], [
      item('Shortsword', 'Weapon'), item('Shortsword', 'Offhand'),
    ]);
    expect(build.skills[0]).toMatchObject({ slot: 'Weapon 2' });
    expect(discoverGrantedSkills(build)).toEqual([expect.objectContaining({
      skillNameRaw: 'Parry', skillIdAttr: 'ParrySwordPlayer', alreadyLinkedGroupId: build.skills[0]!.id,
    })]);
  });

  it('preserves explicit weapon variants when the base catalog is cold', () => {
    const build = character([skill('Parry', 'Dagger', true), skill('Parry', 'Two Hand Sword')]);
    const xml = buildToPobXml(build);
    const mock = vi.spyOn(data, 'getBaseItemStats').mockReturnValue(undefined);
    try {
      const restored = xmlToBuild(xml);
      expect(parry(restored, 'ParryDaggerPlayer')).toBeDefined();
      expect(parry(restored, 'ParrySwordTwoHandPlayer')).toBeDefined();
      expect(summary(parry(restored, 'ParryDaggerPlayer'))).toEqual(summary(parry(build, 'ParryDaggerPlayer')));
    } finally {
      mock.mockRestore();
    }
  });

  it('infers legacy item provenance and weapon set when explicit flags are absent', () => {
    const build = character([skill('Parry', 'Dagger', true), skill('Parry', 'Two Hand Sword')]);
    const xml = buildToPobXml(build).replace(/ (?:set[123]|weaponSets|fromItem)="[^"]*"/g, '');
    const restored = xmlToBuild(xml);
    expect(summary(parry(restored, 'ParryDaggerPlayer'))).toEqual(summary(parry(build, 'ParryDaggerPlayer')));
    expect(summary(parry(restored, 'ParrySwordTwoHandPlayer'))).toEqual(summary(parry(build, 'ParrySwordTwoHandPlayer')));
    // Older PoB builds used the single generic Parry ID, even on daggers.
    const legacy = xmlToBuild(xml.replace('skillId="ParryDaggerPlayer"', 'skillId="ParrySwordTwoHandPlayer"'));
    expect(parry(legacy, 'ParryDaggerPlayer').gems).toHaveLength(2);
    const noSource = xmlToBuild(xml.replace(/ source="[^"]*"/g, ''));
    expect(summary(parry(noSource, 'ParryDaggerPlayer'))).toEqual(summary(parry(build, 'ParryDaggerPlayer')));
  });

  it('keeps valid unique IDs when only some groups match on reimport', () => {
    const original = character([skill('Spark'), skill('Parry', 'Dagger')]);
    const incoming = character([skill('Parry', 'Dagger'), skill('Fireball')]);
    incoming.mainSkillGroupId = incoming.skills[0]!.id;
    const merged = reconcileCharacterImportSkills(incoming, original);
    expect(new Set(merged.skills.map(g => g.id)).size).toBe(merged.skills.length);
    expect(merged.skills.find(g => g.id === merged.mainSkillGroupId)?.gems[0]?.skillIdAttr).toBe('ParryDaggerPlayer');
  });

  it('matches identical shield skill IDs by set rather than response order', () => {
    const gear = [item('Leather Buckler', 'Offhand'), item('Soaring Targe', 'Offhand2')];
    const original = character([skill('Parry', 'Buckler'), skill('Parry', 'Targe')], gear);
    original.skills[1]!.enabled = false;
    original.mainSkillGroupId = original.skills[1]!.id;
    const merged = reconcileCharacterImportSkills(character([skill('Parry', 'Targe'), skill('Parry', 'Buckler')], gear), original);
    expect(merged.skills.find(g => g.id === merged.mainSkillGroupId)).toMatchObject({ slot: 'Weapon 2 Swap', enabled: false });
    expect(merged.skills.find(g => g.slot === 'Weapon 2')?.enabled).toBe(true);
  });
});

describe('item-triggered skill import (#2979)', () => {
  const belt: GggRawItem = {
    ...item('Plate Belt', 'Belt'), name: "Solerai's Radiance", frameType: 3,
    grantedSkills: [{ name: 'Grants Skill', values: [['Level 19 Blazing Glare', 25]] }],
  };
  const tidebreaker = (inventoryId: string): GggRawItem => ({
    ...item('Pointed Maul', inventoryId), name: 'Tidebreaker', frameType: 3,
    implicitMods: ['Grants Skill: Level 10 Anchor Drop'],
  });
  const glare: GggRawItem = {
    ...skill('Blazing Glare'),
    properties: [{ name: 'Level', values: [['19']] }, { name: 'Quality', values: [['+12%']] }],
    socketedItems: ['Cooldown Recovery II', 'Elemental Discharge', 'Execute III', 'Elemental Penetration']
      .map(baseType => ({ baseType, support: true })),
  };
  const importSkills = (skills: GggRawItem[], gear: GggRawItem[]) =>
    parseCharacterJsonToBuildWithDiagnostics({ game: 'poe2', itemsJson: {
      character: { class: 'Warrior', level: 90, equipment: gear, skills },
    } });

  it('keeps the belt grant and its four links through reimport and XML round-trip', () => {
    const spark: GggRawItem = { ...skill('Spark'), properties: [{ name: 'Level', values: [['20']] }] };
    const { build, skippedGems } = importSkills([glare, spark], [belt]);
    expect(skippedGems).toEqual([]);
    expect(build.skills).toHaveLength(2);
    expect(build.skills[1]!.gems[0]).toMatchObject({ gemId: 'poe2_spark', level: 20 });
    expect(build.skills[1]!.gems[0]!.fromItem).toBeUndefined();
    expect(build.skills[1]!.slot).toBeUndefined();
    expect(build.skills[0]).not.toHaveProperty('weaponSets');

    const incoming = character([spark, { ...glare, socketedItems: [] }], [belt]);
    const merged = reconcileCharacterImportSkills(incoming, build);
    const exportedXml = buildToPobXml(build);
    expect(exportedXml).toContain('source="Item:1:Solerai&apos;s Radiance, Plate Belt"');
    for (const current of [build, merged, xmlToBuild(exportedXml)]) {
      const groups = current.skills.filter(g => g.gems[0]?.skillIdAttr === 'BlazingGlarePlayer');
      expect(groups).toHaveLength(1);
      const group = groups[0]!;
      expect(group).toMatchObject({ slot: 'Belt', source: "Item:Belt:Solerai's Radiance" });
      expect(group.weaponSets ?? [1, 2, 3]).toEqual([1, 2, 3]);
      expect(group.gems[0]).toMatchObject({
        gemId: 'poe2_blazingglare', fromItem: true, level: 19, quality: 12,
      });
      expect(group.gems.slice(1).map(g => g.gemId)).toEqual([
        'poe2_cooldownrecoverysupporttwo', 'poe2_elementaldischarge',
        'poe2_executesupportthree', 'poe2_elementalpenetrationsupport',
      ]);
      expect(discoverGrantedSkills(current).filter(g => g.skillNameRaw === 'Blazing Glare'))
        .toEqual([expect.objectContaining({ alreadyLinkedGroupId: group.id })]);
    }
  });

  it.each([0, 4])('diagnoses missing grants and skips the entire group with %i supports', count => {
    const active = { ...glare, socketedItems: glare.socketedItems!.slice(0, count) };
    const { build, skippedGems } = importSkills([active, skill('Spark')], []);
    expect(build.skills).toMatchObject([{ gems: [{ gemId: 'poe2_spark' }] }]);
    expect(skippedGems).toEqual([{ name: 'Blazing Glare', kind: 'active', skippedSupportCount: count, slot: undefined }]);
  });

  it('links the first Tidebreaker and discovers the second separately (#3074)', () => {
    const { build, skippedGems } = importSkills([skill('Anchor Drop', undefined, true)],
      [tidebreaker('Weapon'), tidebreaker('Weapon2')]);
    expect(skippedGems).toEqual([]);
    for (const current of [build, roundTrip(build)]) {
      expect(current.skills).toMatchObject([{
        slot: 'Weapon 1', weaponSets: [1], gems: [
          { skillIdAttr: 'AnchorDropPlayer', fromItem: true }, { gemId: 'poe2_minionpactsupport' },
        ],
      }]);
      const grants = discoverGrantedSkills(current, { includeInactive: true }).filter(g => g.skillNameRaw === 'Anchor Drop');
      expect(grants).toHaveLength(2);
      expect(grants.flatMap(g => g.alreadyLinkedGroupId ?? [])).toEqual([current.skills[0]!.id]);
    }
  });

  it('reports different skill IDs with the same display name as ambiguous (#3074)', () => {
    const gear = ['AnchorDropPlayer', 'OtherAnchorDropPlayer'].map((skillId, index) => ({
      ...item('Pointed Maul', index ? 'Weapon2' : 'Weapon'),
      grantedSkills: [{ name: 'Anchor Drop', skillId, level: 10 }],
    }));
    const { build, skippedGems } = importSkills([skill('Anchor Drop', undefined, true), skill('Spark')], gear);
    expect(skippedGems).toEqual([{ name: 'Anchor Drop', kind: 'active', skippedSupportCount: 1, itemGrantIssue: 'ambiguous' }]);
    expect(build.skills).toMatchObject([{ gems: [{ gemId: 'poe2_spark' }] }]);
  });

  it('binds Anchor Drop to the granting swap weapon', () => {
    const build = character([skill('Anchor Drop')], [tidebreaker('Weapon2')]);
    expect(build.skills[0]).toMatchObject({
      slot: 'Weapon 1 Swap', weaponSets: [2], source: 'Item:Weapon 1 Swap:Tidebreaker',
      gems: [{ gemId: 'poe2_anchordrop', skillIdAttr: 'AnchorDropPlayer', fromItem: true }],
    });
  });

  it.each(['炽燃怒视', '怒炎之視'])('matches %s on either skill name field', name => {
    for (const raw of [skill(name), { baseType: name }]) {
      expect(character([raw], [belt]).skills[0]).toMatchObject({
        slot: 'Belt', gems: [{ skillIdAttr: 'BlazingGlarePlayer', fromItem: true }],
      });
    }
  });

  it('never binds an item trigger as a support or a support flagged as the first gem', () => {
    const support = { ...skill('Blazing Glare'), support: true };
    const { build, skippedGems } = importSkills([{ ...skill('Spark'), socketedItems: [support] }, support], [belt]);
    expect(build.skills).toMatchObject([{ gems: [{ gemId: 'poe2_spark' }] }]);
    expect(skippedGems).toMatchObject([
      { name: 'Blazing Glare', kind: 'support', parentSkillName: 'Spark' },
      { name: 'Blazing Glare', kind: 'active', skippedSupportCount: 0 },
    ]);
  });

  it('ignores Squire grants and keeps ordinary and ascendancy skills independent of equipment', () => {
    const gear = [
      { ...item('Iron Ring', 'Ring'), explicitMods: ['Grants Skill: Lightning Bolt', 'Grants Skill: Elemental Storm'] },
      { ...item('Iron Hat', 'SquireHelm'), grantedSkills: belt.grantedSkills },
    ];
    const { build, skippedGems } = importSkills([skill('Lightning Bolt'), skill('Elemental Storm'), glare], gear);
    expect(build.skills.map(g => g.gems[0]?.gemId)).toEqual(['poe2_lightningbolt', 'poe2_ascendancyelementalstorm']);
    for (const group of build.skills) {
      expect(group.gems[0]!.fromItem).toBeUndefined();
      expect(group.slot).toBeUndefined();
    }
    expect(skippedGems).toMatchObject([{ name: 'Blazing Glare', kind: 'active' }]);
  });

  it('exports the canonical effect ID for Engulf in Darkness', () => {
    const gear = { ...item('Plate Belt', 'Belt'), explicitMods: ['Grants Skill: Level 19 Engulf in Darkness'] };
    const { build, skippedGems } = importSkills([skill('Engulf in Darkness')], [gear]);
    expect(skippedGems).toEqual([]);
    expect(build.skills).toMatchObject([{
      slot: 'Belt', gems: [{
        gemId: 'poe2_engulfindarkness', skillIdAttr: 'EngulfedInDarknessFromHitWithChaosSkillsPlayer', fromItem: true,
      }],
    }]);
    expect(buildToPobXml(build)).toContain('skillId="EngulfedInDarknessFromHitWithChaosSkillsPlayer"');
  });

  it.each([
    ['炽燃怒视', { implicitMods: ['获得技能：等级 19 炽燃怒视'] }],
    ['怒炎之視', { explicitMods: ['賦予技能：等級 19 怒炎之視'] }],
    ['Blazing Glare', {
      implicitMods: ['Grants Skill: Level 19 Blazing Glare'], explicitMods: ['获得技能：等级 19 炽燃怒视'],
    }],
  ] as const)('binds %s once from belt modifiers alone', (name, mods) => {
    const { build, skippedGems } = importSkills([skill(name)], [{ ...item('Plate Belt', 'Belt'), ...mods }]);
    expect(skippedGems).toEqual([]);
    expect(build.skills).toMatchObject([{
      slot: 'Belt', gems: [{ gemId: 'poe2_blazingglare', skillIdAttr: 'BlazingGlarePlayer', fromItem: true }],
    }]);
  });

  it('resolves player effects for explicit grants with alternate IDs and multiple variants', () => {
    const gear = { ...item('Plate Belt', 'Belt'), explicitMods: [
      'Grants Level 10 Molten Shower Skill', 'Grants Skill: Storm Caster',
    ] };
    const build = character([skill('Molten Shower'), skill('Storm Caster')], [gear]);
    expect(build.skills.map(g => g.gems[0]?.skillIdAttr))
      .toEqual(['TriggeredMoltenShowerPlayer', 'ByrnabasTornadoColdPlayer']);
  });

  it.each([
    'Grants Skill: Level 19 [BlazingGlare|Blazing Glare]',
    '獲得技能 等級 19 怒炎之視',
    '赋予技能: 等级 19 炽燃怒视',
  ])('reads and deduplicates a base grant on the same item: %s', line => {
    const mock = vi.spyOn(data, 'getBaseItemStats').mockReturnValue({
      itemType: 'Belt', implicit: `+10 to Strength\\n${line}`,
    });
    try {
      const base = item('Plate Belt', 'Belt');
      for (const gear of [base, { ...base, implicitMods: ['Grants Skill: 怒炎之視'] }]) {
        expect(character([skill('Blazing Glare')], [gear]).skills[0]).toMatchObject({
          slot: 'Belt', gems: [{ skillIdAttr: 'BlazingGlarePlayer', fromItem: true }],
        });
      }
    } finally {
      mock.mockRestore();
    }
  });
});

describe('1.0 character campaign rewards', () => {
  it.each([
    ['60 [BrokenFace|Broken Boss Faces]', 60], ['59 个[BrokenFace|毁面首领]', 59],
    ['23 個毀面首領', 23], ['1 Broken Boss Face', 1], ['0 毁面首领', 0],
  ] as const)('imports %s into the boss config and preserves it through XML', (line, count) => {
    const build = character([], [], { quest_stats: [line, '+1 Charm Slot'] });
    expect(build.config.configBossFaceBroken).toBe(count);
    expect(build.config.customMods ?? '').toBe('');
    expect(roundTrip(build).config.configBossFaceBroken).toBe(count);
  });

  it('ignores missing or invalid boss counts and handles multiline or non-string quest_stats entries', () => {
    expect(character([], []).config.configBossFaceBroken).toBeUndefined();
    expect(character([], [], { quest_stats: ['-1 Broken Boss Faces', '2.5 毁面首领'] }).config.configBossFaceBroken).toBeUndefined();
    const multiline = character([], [], {
      quest_stats: ['60 Broken Boss Faces\n+5 to Strength', null as unknown as string],
    });
    expect(multiline.config.configBossFaceBroken).toBe(60);
  });

  it('keeps explicit tattoo name over grantedStrength fallback, ignores [null] stats, and never leaks unmatched quest overrides', () => {
    const named = character([], [], {
      hashes: [7855],
      skill_overrides: {
        7855: { name: 'Fire Tattoo of Ngamahu', grantedStrength: 5 },
      },
    });
    expect(named.tree.masteryEffects[7855]).toBe('47471');
    expect(named.tree.attributeOverrides).toBeUndefined();

    const nullStats = character([], [], {
      hashes: [7855],
      skill_overrides: {
        7855: { stats: [null as unknown as string] },
      },
    });
    expect(nullStats.tree.masteryEffects[7855]).toBeUndefined();
    expect(nullStats.tree.attributeOverrides).toBeUndefined();

    const unmatched = character([], [], {
      hashes: [7855],
      skill_overrides: {
        7855: { grantedStrength: 5, stats: ['+5% to Cold Resistance'] },
      },
    });
    expect(unmatched.tree.masteryEffects[7855]).toBeUndefined();
    expect(unmatched.tree.attributeOverrides).toBeUndefined();
    expect(buildToPobXml(unmatched)).not.toContain('nodeId="7855"');
  });

  it('uses granted attributes for quest tattoos and keeps ordinary travel choices separate', () => {
    const { tree } = character([], [], { hashes: [7855, 61559, 30762, 100], skill_overrides: {
      7855: { grantedStrength: 5 }, 61559: { grantedIntelligence: 5, stats: [] },
      30762: { grantedDexterity: 5 }, 100: { grantedDexterity: 5 },
    } });
    expect(tree.masteryEffects).toEqual({ 7855: '28411', 61559: '29191', 30762: '27836' });
    expect(tree.attributeOverrides).toEqual({ 100: 'dex' });
  });

  it('resolves all English, CN and TW quest stats even with unknown override IDs', () => {
    const nodes = Object.values(getTreeForGame('poe2').nodes).filter(n => n.isQuestReward && n.variantEffects);
    expect(nodes).toHaveLength(7);
    for (const node of nodes) {
      for (const effect of node.variantEffects!) {
        for (const stats of [effect.stats, effect.statsZh, effect.statsZhTw]) {
          const { tree } = character([], [], { hashes: [node.id], skill_overrides: {
            [node.id]: { id: 'UnknownFlag', stats },
          } });
          expect(tree.masteryEffects[node.id]).toBe(String(effect.id));
          expect(tree.attributeOverrides).toBeUndefined();
        }
      }
    }
  });
});

describe('sync43 ascendancy choice import (#2818)', () => {
  it('imports Master at Arms variants and preserves dependent nodes on XML roundtrip and reimport', () => {
    const build = character([], [], { hashes: [635, 52449], skill_overrides: { '635': { name: ' Forge of the Molten One ' } } }, 'Master at Arms');
    expect(build.tree.masteryEffects['635']).toBe('19007');
    expect(roundTrip(build).tree.masteryEffects['635']).toBe('19007');
    expect(roundTrip(build).tree.allocatedNodeIds).toContain(52449);
    const next = character([], [], { hashes: [635, 52449], skill_overrides: { '635': { name: 'Tempest of the Snowy Peaks' } } }, 'Master at Arms');
    const merged = reconcileCharacterImportSkills(next, build);
    expect(merged.tree.masteryEffects['635']).toBe('19993');
    expect(roundTrip(merged).tree.allocatedNodeIds).toContain(52449);
    expect(roundTrip(merged).tree.masteryEffects['635']).toBe('19993');
  });

  it.each([['Choice of Power', '664'], ['Choice of Mana', '26283'], ['Choice of Life', '56331']])(
    'imports Lucid Dreaming %s', (name, id) => {
      const build = character([], [], { hashes: [52395], skill_overrides: { '52395': { name } } }, 'Acolyte of Chayula');
      expect(build.tree.masteryEffects['52395']).toBe(id);
      expect(roundTrip(build).tree.masteryEffects['52395']).toBe(id);
    },
  );

  it('accepts EN, CN, TW names and effect ID fallback while ignoring unknown choices', () => {
    const node = getTreeForGame('poe2').nodes[635]!;
    const effect = node.variantEffects!.find(e => e.id === 19007)!;
    for (const name of [effect.name.en.toUpperCase(), effect.name.zh, effect.name.zhTw].filter(Boolean)) {
      expect(character([], [], { hashes: [635], skill_overrides: { '635': { name } } }).tree.masteryEffects['635']).toBe('19007');
    }
    expect(character([], [], { skill_overrides: { '635': { id: '19993', name: 'Unknown' } } }).tree.masteryEffects['635']).toBe('19993');
    expect(character([], [], { skill_overrides: { '635': { name: 'Unknown' } } }).tree.masteryEffects['635']).toBeUndefined();
  });

  it('reads legacy passives, explicit mastery selections and attribute choices', () => {
    const build = parseCharacterJsonToBuild({ game: 'poe2', passivesJson: {
      hashes: [635, 52395], mastery_effects: { '635': 19007 }, skill_overrides: {
        '52395': { name: 'Choice of Life' }, '100': { grantedStrength: 5 },
        '101': { stats: ['+5 to Dexterity'] }, '102': { grantedIntelligence: 5 },
      },
    } });
    expect(build.tree.masteryEffects).toMatchObject({ '635': '19007', '52395': '56331' });
    expect(build.tree.attributeOverrides).toMatchObject({ '100': 'str', '101': 'dex', '102': 'int' });
    expect(roundTrip(build).tree.masteryEffects).toMatchObject({ '635': '19007', '52395': '56331' });
  });

  it('preserves WeGame attributes and custom node overrides alongside variant choices', () => {
    const build = parseWeGamePoe2Build({ talentTree: { talent_tree: {
      hashes: [635, 52395], skill_overrides: {
        '635': { name: 'Forge of the Molten One', stats: ['Synthetic variant description'] },
        '52395': { name: 'Choice of Mana' },
        '100': { grantedStrength: 5 }, '101': { stats: ['+5 to Dexterity'] },
        '102': { id: 'generic_attribute_intelligence' },
        '103': { name: 'Custom node', stats: ['+10 to maximum Life'] },
      },
    } } });
    expect(build.tree.masteryEffects).toMatchObject({ '635': '19007', '52395': '26283' });
    expect(build.tree.attributeOverrides).toMatchObject({ '100': 'str', '101': 'dex', '102': 'int' });
    expect(build.tree.nodeOverrides).toEqual({ '103': { name: 'Custom node', stats: ['+10 to maximum Life'] } });
    expect(roundTrip(build).tree.masteryEffects).toMatchObject({ '635': '19007', '52395': '26283' });
  });
});

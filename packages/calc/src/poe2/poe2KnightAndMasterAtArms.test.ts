import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as gameData from '@webpob/data';
import { ModFlag, type Build, type Item, type WeaponBaseStats } from '@webpob/core';
import {
  createEmptyBuild, hydrateCompactTree, registerBaseItems, registerGemsData, registerTreeData,
  type CompactBaseItemsPayload, type CompactGemsPayload, type CompactTreePayload,
} from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';
import { discoverGrantedSkills } from '../grantedSkills.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';

const data = <T>(file: string): T => JSON.parse(readFileSync(
  new URL(`../../../../apps/web/public/data/${file}.json`, import.meta.url), 'utf8')) as T;
const tree = hydrateCompactTree(data<CompactTreePayload>('poe2-tree-1_0'));
const parse = (line: string) => parseModLine(line, 'Regression: Knight and Master at Arms', { game: 'poe2' });

beforeAll(() => {
  registerTreeData(tree);
  registerBaseItems(data<CompactBaseItemsPayload>('poe2-bases'));
  registerGemsData('poe2', data<CompactGemsPayload>('poe2-gems'));
});

function empty(): Build {
  const build = createEmptyBuild('poe2');
  build.classId = 'Duelist';
  build.items = {};
  build.equipped = {};
  build.skills = [];
  build.tree = { ...build.tree, treeVersion: '1_0', allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  return build;
}

function crusade(effect: number, count: number, surrounded: boolean, reverse = false): Build {
  const build = empty();
  build.ascendancyId = 'Knight';
  // Follow the shipped, connected Bannerlord route to Lead the Crusade.
  build.tree.allocatedNodeIds = [50986, 39383, 3731, 36189, 30474, 52121];
  build.tree.masteryEffects = { 52121: String(effect) };
  build.config.conditionSurrounded = surrounded;
  build.config.rawInputs = reverse
    ? { multiplierNearbyEnemies: 1, multiplierNearbyRareOrUniqueEnemies: count }
    : { multiplierNearbyRareOrUniqueEnemies: count, multiplierNearbyEnemies: 1 };
  return build;
}

describe('PoB2 #2806 Lead the Crusade', () => {
  it('hydrates both shipped choices with complete Chinese localization', () => {
    const options = tree.nodes[52121]!.variantEffects!;
    expect(options.map(v => v.id)).toEqual([48839, 996]);
    expect(options.map(v => v.name.en)).toEqual(['Crusade of Justice', 'Crusade of Faith']);
    expect(options.map(v => v.name.zh)).toEqual(['正义圣战', '信仰圣战']);
    expect(options.map(v => v.name.zhTw)).toEqual(['正義聖戰', '信仰聖戰']);
    for (const option of options) {
      expect(option.stats).toHaveLength(3);
      for (const lines of [option.statsZh, option.statsZhTw]) {
        expect(lines).toHaveLength(3);
        for (const line of lines!) expect(line).not.toMatch(/[A-Za-z]{3,}|\[[^\]]*\|[^\]]*\]/);
      }
    }
  });

  it.each([48839, 996])('round-trips effect %s as a VariantOverride and collects its chosen stats', effect => {
    const build = crusade(effect, 1, true);
    const xml = buildToPobXml(build);
    expect(xml).toContain(`<VariantOverride nodeId="52121" effectId="${effect}" />`);
    const imported = xmlToBuild(xml);
    expect(imported.tree.masteryEffects[52121]).toBe(String(effect));
    for (const candidate of [build, imported]) {
      const { db } = runCalcSetup(candidate);
      expect(db.more('Damage')).toBeCloseTo(1.15, 12);
      expect(db.more('DamageTaken')).toBeCloseTo(0.85, 12);
      expect(db.sum('BASE', 'GloryGeneration')).toBe(1.5);
    }
  });

  for (const effect of [48839, 996]) {
    for (const count of [0, 1, 2]) {
      it.each([false, true])(`effect ${effect} with ${count} rare/unique enemies and Surrounded=%s`, surrounded => {
        for (const reverse of [false, true]) {
          const { db } = runCalcSetup(crusade(effect, count, surrounded, reverse));
          const damageActive = effect === 48839 ? count === 1 : surrounded;
          const mitigationActive = effect === 48839 ? surrounded : count === 1;
          expect(db.getEvalContext().multipliers.NearbyRareOrUniqueEnemies).toBe(count);
          expect(db.more('Damage')).toBeCloseTo(damageActive ? 1.15 : 1, 12);
          expect(db.more('DamageTaken')).toBeCloseTo(mitigationActive ? 0.85 : 1, 12);
        }
      });
    }
  }

  it.each(['15% more Damage', '15% less Damage taken'])('%s has both single-enemy gates', prefix => {
    const mods = parse(`${prefix} while a single Rare or Unique enemy is in your Presence`);
    expect(mods).toHaveLength(1);
    expect(mods[0]).toMatchObject({ name: prefix.includes('taken') ? 'DamageTaken' : 'Damage', type: 'MORE', value: prefix.includes('taken') ? -15 : 15,
      tags: [{ type: 'MultiplierThreshold', var: 'NearbyRareOrUniqueEnemies', threshold: 1 },
        { type: 'Condition', var: 'AtMostOneNearbyRareOrUniqueEnemy' }] });
    const db = new ModDB();
    db.addMods(mods);
    db.setMultiplier('NearbyRareOrUniqueEnemies', 2);
    db.setCondition('AtMostOneNearbyRareOrUniqueEnemy', true);
    expect(db.more(mods[0]!.name)).toBe(1);
  });
});

function equipment(baseName: string, slot: 'Weapon 1' | 'Weapon 2' | 'Weapon 1 Swap' | 'Weapon 2 Swap' | 'Body Armour' | 'Helmet', rawText?: string, weaponType?: WeaponBaseStats['weaponType']): Build {
  const build = empty();
  if (slot.endsWith(' Swap')) build.activeWeaponSet = 2;
  const item: Item = { id: 'synthetic', name: 'Synthetic requirement fixture', baseName, slotType: slot,
    rarity: 'NORMAL', quality: 0, implicits: [], explicits: [], rawText,
    ...(weaponType ? { weaponStats: { weaponType, physicalMin: 1, physicalMax: 2, attacksPerSecond: 1, critChance: 5, twoHanded: false } } : {}) };
  build.items = { synthetic: item };
  build.equipped = { [slot]: item.id };
  return build;
}

function withNotable(build: Build, name: string): Build {
  const notable = Object.values(tree.nodes).find(n => n.name.en === name)!;
  build.ascendancyId = 'Master at Arms';
  // A compact registered tree isolates the notable while retaining shipped text.
  const version = `knight-maa-${notable.id}`;
  registerTreeData({ game: 'poe2', version, nodes: { [notable.id]: notable }, classStartNodeIds: {} });
  build.tree.treeVersion = version;
  build.tree.allocatedNodeIds = [notable.id];
  return build;
}

describe('PoB2 #2806 martial weapon requirements', () => {
  it.each([['Manifold Master', 38], ['Vaal Artefacts', 33]] as const)(
    '%s falls back to optional base requirement metadata without raw headers', (name, expected) => {
      const original = gameData.getBaseItemStats;
      const lookup = vi.spyOn(gameData, 'getBaseItemStats').mockImplementation((baseName, quality, game) => {
        const base = original(baseName, quality, game);
        // Upstream Plated Mace req = { level = 26, str = 48 }. The shared
        // loader owns hydration of this optional compact-base metadata.
        return baseName === 'Plated Mace' ? { ...base, requirements: { str: 48, dex: 0, int: 0 } } : base;
      });
      try {
        const build = withNotable(equipment('Plated Mace', 'Weapon 1'), name);
        expect(runCalcSetup(build).db.getEvalContext().stats['StrRequirementsOnWeapon 1']).toBe(expected);
        build.items.synthetic!.rawText = 'Requires: Level 26';
        expect(runCalcSetup(build).db.getEvalContext().stats['StrRequirementsOnWeapon 1']).toBe(expected);
        build.items.synthetic!.rawText = 'Requires: 60 Str';
        expect(runCalcSetup(build).db.getEvalContext().stats['StrRequirementsOnWeapon 1']).toBe(Math.floor(60 * (name === 'Manifold Master' ? 0.8 : 0.7)));
      } finally {
        lookup.mockRestore();
      }
    });

  it.each([['Manifold Master', 0.8, 38], ['Vaal Artefacts', 0.7, 33]] as const)(
    '%s floors Plated Mace Strength requirements', (name, multiplier, expected) => {
      const { db } = runCalcSetup(withNotable(equipment('Plated Mace', 'Weapon 1', 'Str: 48'), name));
      expect(db.getEvalContext().stats.GlobalWeaponAttributeRequirements).toBe(multiplier);
      expect(db.getEvalContext().stats.GlobalItemAttributeRequirements).toBe(1);
      expect(db.getEvalContext().stats['StrRequirementsOnWeapon 1']).toBe(expected);
    });

  it.each(['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap'] as const)('reads Requires and headers on %s', slot => {
    const build = equipment('Plated Mace', slot, 'Requires: Level 26, 48 Str, 13 Dex, 17 Int\nStr: 48');
    build.config.customMods = 'Martial Weapons have 20% reduced Attribute Requirements';
    const stats = runCalcSetup(build).db.getEvalContext().stats;
    expect(stats[`StrRequirementsOn${slot}`]).toBe(38);
    expect(stats[`DexRequirementsOn${slot}`]).toBe(10);
    expect(stats[`IntRequirementsOn${slot}`]).toBe(13);
  });

  it.each([
    ['Synthetic Body Armour', 'Body Armour', undefined], ['Synthetic Helmet', 'Helmet', undefined],
    ['Attuned Wand', 'Weapon 1', 'Wand'], ['Ashen Staff', 'Weapon 1', 'Staff'],
    ['Rattling Sceptre', 'Weapon 1', undefined], ['Twig Focus', 'Weapon 2', undefined],
    ['Splintered Tower Shield', 'Weapon 2', undefined], ['Broadhead Quiver', 'Weapon 2', undefined],
  ] as const)('keeps %s requirements unaffected by martial reductions', (base, slot, type) => {
    const build = equipment(base, slot, 'Str: 48\nDex: 13\nInt: 17', type);
    build.config.customMods = 'Martial Weapons have 30% reduced Attribute Requirements';
    const stats = runCalcSetup(build).db.getEvalContext().stats;
    expect(stats[`StrRequirementsOn${slot}`]).toBe(48);
    expect(stats[`DexRequirementsOn${slot}`]).toBe(13);
    expect(stats[`IntRequirementsOn${slot}`]).toBe(17);
  });

  it('combines increased, reduced, global and triple requirements exactly once', () => {
    const build = equipment('Plated Mace', 'Weapon 1', 'Str: 48');
    build.config.customMods = ['Martial Weapons have 20% reduced Attribute Requirements',
      'Martial Weapons have 10% increased Attribute Requirements', '10% reduced Attribute Requirements',
      'Triple attribute requirements of martial weapons'].join('\n');
    const { db } = runCalcSetup(build);
    expect(db.sum('INC', 'MartialWeaponAttributeRequirements')).toBe(0);
    expect(db.getEvalContext().stats.GlobalItemAttributeRequirements).toBe(0.9);
    expect(db.getEvalContext().stats.GlobalWeaponAttributeRequirements).toBeCloseTo(2.4);
    expect(db.getEvalContext().stats['StrRequirementsOnWeapon 1']).toBe(115);
  });

  it.each(['Wrapped Quarterstaff', 'Long Quarterstaff', 'Alpha Talisman'])('recognizes %s as martial using its official base type', base => {
    const build = equipment(base, 'Weapon 1', 'Str: 48\nDex: 13');
    build.config.customMods = 'Martial Weapons have 20% reduced Attribute Requirements';
    const stats = runCalcSetup(build).db.getEvalContext().stats;
    expect(stats['StrRequirementsOnWeapon 1']).toBe(38);
    expect(stats['DexRequirementsOnWeapon 1']).toBe(10);
  });

  it('emits only the canonical requirement modifier and clamps requirements at zero', () => {
    const build = equipment('Plated Mace', 'Weapon 1', 'Str: 48');
    build.config.customMods = 'Martial Weapons have 20% reduced Attribute Requirements';
    const { db } = runCalcSetup(build);
    // The parser emits exactly one canonical mod for each martial reduction.
    expect(db.sum('INC', 'GlobalWeaponAttributeRequirements')).toBe(-20);
    build.config.customMods = 'Martial Weapons have 120% reduced Attribute Requirements';
    const clamped = runCalcSetup(build).db.getEvalContext().stats;
    expect(clamped.GlobalWeaponAttributeRequirements).toBe(0);
    expect(clamped['StrRequirementsOnWeapon 1']).toBe(0);
  });

  it('applies generic reductions to caster weapons without applying martial reductions', () => {
    const build = equipment('Ashen Staff', 'Weapon 1', 'Str: 48\nInt: 17');
    build.config.customMods = 'Martial Weapons have 20% reduced Attribute Requirements\n10% reduced Attribute Requirements';
    const stats = runCalcSetup(build).db.getEvalContext().stats;
    expect(stats['StrRequirementsOnWeapon 1']).toBe(43);
    expect(stats['IntRequirementsOnWeapon 1']).toBe(15);
  });

  it('resolves Plated Mace Str requirements from shipped poe2-bases.json without raw Str headers', () => {
    const base = equipment('Plated Mace', 'Weapon 1');
    expect(runCalcSetup(base).db.getEvalContext().stats['StrRequirementsOnWeapon 1']).toBe(48);

    const manifold = withNotable(equipment('Plated Mace', 'Weapon 1'), 'Manifold Master');
    const manifoldStats = runCalcSetup(manifold).db.getEvalContext().stats;
    expect(manifoldStats['GlobalWeaponAttributeRequirements']).toBeCloseTo(0.8, 6);
    expect(manifoldStats['StrRequirementsOnWeapon 1']).toBe(38);

    const vaal = withNotable(equipment('Plated Mace', 'Weapon 1'), 'Vaal Artefacts');
    const vaalStats = runCalcSetup(vaal).db.getEvalContext().stats;
    expect(vaalStats['GlobalWeaponAttributeRequirements']).toBeCloseTo(0.7, 6);
    expect(vaalStats['StrRequirementsOnWeapon 1']).toBe(33);
  });

  it('keeps PoE 1 armour requirement rounding unchanged', () => {
    const build = equipment('Synthetic Helmet', 'Helmet', 'Str: 48');
    build.game = 'poe1';
    build.config.customMods = 'Martial Weapons have 20% reduced Attribute Requirements\n10% reduced Attribute Requirements';
    const { db } = runCalcSetup(build);
    expect(db.sum('INC', 'GlobalWeaponAttributeRequirements')).toBe(0);
    expect(db.getEvalContext().stats['StrRequirementsOnHelmet']).toBe(43);
  });
});

describe('PoB2 #2806 Karui Artefacts Life Cost scaling', () => {
  it.each([15, 18])('%s%% adds floored Physical damage only to attacks paying Life', percent => {
    const line = `Attacks gain added Physical damage equal to ${percent}% of their Life Cost`;
    const mods = parse(line);
    expect(mods).toHaveLength(2);
    for (const name of ['PhysicalMin', 'PhysicalMax']) {
      expect(mods).toContainEqual(expect.objectContaining({ name, type: 'BASE', value: 1, flags: ModFlag.Attack,
        tags: [{ type: 'PercentStat', stat: 'LifeCost', percent, floor: true }] }));
    }
    const build = percent === 15 ? withNotable(empty(), 'Karui Artefacts') : equipment('Plated Mace', 'Weapon 1');
    if (percent === 18) build.items.synthetic!.explicits = [line];
    const { db } = runCalcSetup(build);
    for (const cost of [101, 0]) {
      db.setStat('LifeCost', cost);
      for (const name of ['PhysicalMin', 'PhysicalMax']) {
        expect(db.sum('BASE', name, ModFlag.Attack)).toBe(cost === 101 ? percent : 0);
        expect(db.sum('BASE', name, ModFlag.Spell)).toBe(0);
      }
    }
  });
});

describe('Master at Arms Formative Years (30726) & Defensive Styles (57008) choices', () => {
  it.each([
    [19496, 'Blades of the Blackguard'],
    [49529, 'Blood of the Arena'],
    [52303, 'Sand of the Dunes'],
  ])('grants %s when Formative Years selects effect %d and grants nothing when unselected', (effectId, skillEn) => {
    const base = empty();
    base.ascendancyId = 'Master at Arms';
    // Path: Duelist start (50986) -> Master at Arms start (62386) -> Armour and Evasion (45394) -> Formative Years (30726)
    base.tree.allocatedNodeIds = [50986, 62386, 45394, 30726];
    base.tree.masteryEffects = {};
    expect(discoverGrantedSkills(base).map(c => c.skillNameRaw)).not.toContain(skillEn);

    const selected = structuredClone(base);
    selected.tree.masteryEffects = { 30726: String(effectId) };
    const granted = discoverGrantedSkills(selected);
    expect(granted.map(c => c.skillNameRaw)).toContain(skillEn);

    const roundTripped = xmlToBuild(buildToPobXml(selected));
    expect(roundTripped.tree.masteryEffects[30726]).toBe(String(effectId));
  });

  it('applies Defensive Styles (57008) Restraint RageEffect reduction and Abundance leech modifier only when selected', () => {
    const base = empty();
    base.ascendancyId = 'Master at Arms';
    base.tree.allocatedNodeIds = [50986, 62386, 45394, 30726, 1276, 57008];
    base.tree.masteryEffects = {};
    expect(runCalcSetup(base).db.more('RageEffect')).toBe(1);
    expect(runCalcSetup(base).db.more('LifeLeechAmount')).toBe(1);

    const restraint = structuredClone(base);
    restraint.tree.masteryEffects = { 57008: '60964' };
    expect(runCalcSetup(restraint).db.more('RageEffect')).toBeCloseTo(0.7, 6);

    // Sync effective Rage down into PerStat:Rage when RageEffect MORE reduces effective Rage (30 * 0.7 = 21 -> floor(21/10) * 12 = 24% vs 36%).
    const bestialBase = structuredClone(base);
    bestialBase.items.amulet = {
      id: 'amulet',
      name: 'Rage Anoint',
      baseName: 'Gold Amulet',
      rarity: 'RARE',
      slotType: 'Amulet',
      quality: 0,
      implicits: ['Allocates Bestial Rage'],
      explicits: [],
    };
    bestialBase.equipped = { Amulet: 'amulet' };
    bestialBase.config.rawInputs = { multiplierRage: 30 };
    const bestialRestraint = structuredClone(bestialBase);
    bestialRestraint.tree.masteryEffects = { 57008: '60964' };

    const baseDb = runCalcSetup(bestialBase).db;
    const restraintDb = runCalcSetup(bestialRestraint).db;
    expect(baseDb.getEvalContext().multipliers.RageEffect).toBe(30);
    expect(baseDb.getEvalContext().stats.Rage).toBe(30);
    expect(restraintDb.getEvalContext().multipliers.RageEffect).toBe(21);
    expect(restraintDb.getEvalContext().stats.Rage).toBe(21);
    expect(baseDb.sum('INC', 'PhysicalDamage', ModFlag.Attack)).toBe(36);
    expect(restraintDb.sum('INC', 'PhysicalDamage', ModFlag.Attack)).toBe(24);

    const abundance = structuredClone(base);
    abundance.tree.masteryEffects = { 57008: '14514' };
    abundance.config.conditionFullLife = true;
    expect(runCalcSetup(abundance).db.more('LifeLeechAmount')).toBeCloseTo(0.2, 6);
  });

  it('applies Acolyte of Chayula Threads of Chaos (3781) Chaos contribution to Freeze and Shock in Elemental Invocation energy estimation', () => {
    const makeBuild = (choice?: string): Build => {
      const b = empty();
      b.classId = 'Monk';
      b.ascendancyId = 'Acolyte of Chayula';
      b.level = 80;
      b.tree.allocatedNodeIds = [74, 1347, 50098, 47344, 3781];
      b.tree.masteryEffects = choice ? { 3781: choice } : {};
      b.skills = [
        {
          id: 'meta',
          label: 'Elemental Invocation',
          enabled: true,
          gems: [
            { instanceId: 'g1', gemId: 'poe2_elementalinvocation', level: 20, quality: 0, enabled: true },
            { instanceId: 'g2', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true },
          ],
        },
        {
          id: 'source',
          label: 'Essence Drain',
          enabled: true,
          gems: [
            { instanceId: 'g3', gemId: 'poe2_essencedrain', level: 20, quality: 0, enabled: true },
          ],
        },
      ];
      b.mainSkillGroupId = 'meta';
      return b;
    };

    const noneOut = calculateBuild(makeBuild()).offence;
    expect(noneOut.energyPerSecond ?? 0).toBe(0);

    const shockOut = calculateBuild(makeBuild('53592')).offence; // Weaving Lightning
    expect(shockOut.energyPerSecond ?? 0).toBeGreaterThan(0);
    expect(shockOut.triggerRate ?? 0).toBeGreaterThan(0);

    const freezeOut = calculateBuild(makeBuild('48096')).offence; // Weaving Cold
    expect(freezeOut.energyPerSecond ?? 0).toBeGreaterThan(0);
    expect(freezeOut.triggerRate ?? 0).toBeGreaterThan(0);
  });
});

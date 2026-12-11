import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ALL_WEAPON_SETS, MANIFOLD_MASTER_NODE_ID, ModFlag, getWeaponSlotsForSet,
  type Build, type GemDefinition, type Item, type PassiveNode, type PassiveTreeData,
  type SkillGroup, type WeaponSetId,
} from '@webpob/core';
import { parseCharacterJsonToBuild } from '@webpob/codec';
import {
  createEmptyBuild, getGemById, getGemsForGame, getTreeForGame, hydrateCompactTree, registerBaseItems,
  registerGemsData, registerPoe2RunesData, registerTreeData, setRegisteredGems,
} from '@webpob/data';
import { calculateBuild, computeNodePower } from '../engine.js';
import { computeNodePowerBatch } from '../calcBreakdown.js';
import { runCalcSetup } from '../calcSetup.js';
import { getActiveEquippedItems, getActiveWeapons, canWieldTwoHandedMartialInOneHand } from '../calcSharedHelpers.js';
import { parseModLine, parseModLines } from '../modParser.js';
import { discoverGrantedSkills } from '../grantedSkills.js';
import { resolveEffectiveWeaponSetForSkill } from '../multiPartAndMetaRuntime.js';
import { resolveActiveTreeReachability } from '../alternateClassStart.js';
import { resolveActiveSocketedJewels } from '../jewelAndTreeSetup.js';
import { resolveActiveTreeNodes } from '../setupTreeCollection.js';
import { pickBestDpsSkillAndWeaponSet } from '../skillAutoSelector.js';
import { buildInactiveWeaponSetGemBonusDb } from '../auraAndBuffRuntime.js';
import { ModDB } from '../modDb.js';
import { applyPoe2PreStatAscendancies } from './ascendancyModsPoe2.js';
import { spiritSkillAvailability, meetsPoe2SkillWeaponRequirement } from './spiritReservation.js';
import { hasPoe2AdditionalWeaponSet } from './weaponSets.js';

const version = 'synthetic-weapon-set-three';
const node = (id: number, stats: string[], adjacent: number[], kind: PassiveNode['kind'] = 'small'): PassiveNode => ({
  id, name: { en: 'Synthetic ' + id, zh: '测试 ' + id }, kind, stats, adjacent, x: id * 10, y: 0,
});
const tree: PassiveTreeData = {
  game: 'poe2', version, classStartNodeIds: { Warrior: 1 },
  nodes: {
    1: node(1, [], [11, 21, 31, 40], 'start'),
    11: node(11, ['+11 to Strength'], [1, 12]),
    12: node(12, [], [11], 'jewel'),
    21: node(21, ['+22 to Strength'], [1, 22]),
    22: node(22, [], [21], 'jewel'),
    31: node(31, ['+33 to Strength', '100% increased Damage'], [1, 32, 33, 34, 41, 42]),
    32: node(32, [], [31], 'jewel'),
    33: node(33, ['100% increased Damage', '+50 to maximum Life'], [31]),
    34: node(34, ['You can wield Two-Handed Axes, Maces and Swords in one hand'], [31], 'keystone'),
    40: node(40, ['Grants Skill: Fireball'], [1]),
    41: node(41, ['Grants Skill: Fireball'], [31]),
    42: node(42, ['100% increased Warcry Cooldown Recovery Rate'], [31]),
    90: node(90, ['+999 to Strength'], []),
  },
};
// Use full-tree pruning while retaining a tiny, deterministic allocation graph.
for (let id = 100; id < 155; id++) tree.nodes[id] = node(id, [], []);

const load = (file: string) => JSON.parse(fs.readFileSync(
  new URL('../../../../apps/web/public/data/' + file, import.meta.url), 'utf8',
));
let officialTree: PassiveTreeData;
beforeAll(() => {
  registerGemsData('poe2', load('poe2-gems.json'));
  registerBaseItems(load('poe2-bases.json'));
  registerPoe2RunesData(load('poe2-runes.json'));
  officialTree = hydrateCompactTree(load('poe2-tree-1_0.json'));
  registerTreeData(officialTree);
  registerTreeData(tree);
  const attack: GemDefinition = {
    id: 'synthetic_ws_attack', game: 'poe2', name: { en: 'Synthetic Strike', zh: '测试打击' },
    category: 'active', color: 'red', tags: ['attack', 'melee'], modFlags: ModFlag.Attack | ModFlag.Melee,
    keywordFlags: 0, stats: [], qualityStats: [], attackDamageMultiplierPct: 100,
  };
  const spirit: GemDefinition = {
    id: 'synthetic_ws_spirit', game: 'poe2', name: { en: 'Synthetic Spirit Buff', zh: '测试精魂增益' },
    category: 'active', color: 'blue', tags: ['buff', 'persistent'], modFlags: 0, keywordFlags: 0,
    stats: [], qualityStats: [], isAuraOrBuff: true, spiritReservation: 30,
    skillTypes: ['Buff', 'Persistent', 'HasReservation'],
  };
  setRegisteredGems('poe2', [...getGemsForGame('poe2'), attack, spirit]);
});

function group(id: string, gemId = 'synthetic_ws_attack', sets?: WeaponSetId[]): SkillGroup {
  return { id, label: id, enabled: true, weaponSets: sets,
    gems: [{ instanceId: id, gemId, level: 20, quality: 0, enabled: true }] };
}
function item(id: string, explicits: string[] = []): Item {
  return { id, name: 'Synthetic ' + id, baseName: 'Synthetic', rarity: 'RARE',
    slotType: 'Any', quality: 0, implicits: [], explicits };
}
function weapon(id: string, damage = 100): Item {
  return { ...item(id), baseName: 'Synthetic Mace', weaponStats: {
    weaponType: 'Mace', twoHanded: false, physicalMin: damage, physicalMax: damage,
    attacksPerSecond: 1, critChance: 0,
  } };
}
function shield(id: string): Item {
  return { ...item(id, ['+30 to Strength']), baseName: 'Synthetic Shield',
    armourStats: { armour: 100, blockChance: 25 } };
}
function buildFor(set: WeaponSetId = 3): Build {
  const b = createEmptyBuild('poe2');
  b.classId = 'Warrior';
  b.ascendancyId = '';
  b.level = 90;
  b.activeWeaponSet = set;
  b.tree = { ...b.tree, treeVersion: version, allocatedNodeIds: [1],
    weaponSet1NodeIds: [], weaponSet2NodeIds: [], weaponSet3NodeIds: [], socketedJewels: {} };
  b.items = {};
  b.equipped = {};
  b.skills = [group('main')];
  b.mainSkillGroupId = 'main';
  Object.assign(b.config, { enemyIsBoss: 'None', enemyLevel: 1, enemyArmour: 0, enemyEvasion: 0,
    enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
    enemyShocked: false, customMods: 'Hits cant be Evaded' });
  return b;
}
function equip(b: Build, set: WeaponSetId, main: Item, off?: Item): void {
  const slots = getWeaponSlotsForSet(set);
  b.items[main.id] = main;
  b.equipped[slots.main] = main.id;
  if (off) {
    b.items[off.id] = off;
    b.equipped[slots.off] = off.id;
  }
}
function withSet(b: Build, set: WeaponSetId): Build {
  return { ...b, activeWeaponSet: set };
}

describe('PoE 2 Weapon Set III mechanisms', () => {
  it.each(['Gain an additional Weapon Set', '获得额外一个武器组', '獲得額外一個武器組'])(
    'parses the semantic unlock and applies custom modifiers: %s', line => {
      expect(parseModLine(line, 'Synthetic', { game: 'poe2' }))
        .toContainEqual(expect.objectContaining({ name: 'AdditionalWeaponSet', type: 'FLAG', value: true }));
      expect(parseModLines([line + '\nSelect 1 free Weapon Mastery for each Weapon Set'], 'Synthetic', { game: 'poe2' }))
        .toContainEqual(expect.objectContaining({ name: 'AdditionalWeaponSet', value: true }));
      const b = buildFor(1);
      b.config.customMods = line;
      expect(runCalcSetup(b).db.flag('AdditionalWeaponSet')).toBe(true);
      expect(hasPoe2AdditionalWeaponSet(b)).toBe(true);
      expect(parseModLine(line, 'Synthetic', { game: 'poe1' }).some(mod => mod.name === 'AdditionalWeaponSet')).toBe(false);
    },
  );

  it('recognizes the official multiline Manifold Master notable and its ID fallback', () => {
    const manifold = officialTree.nodes[MANIFOLD_MASTER_NODE_ID]!;
    expect(manifold.stats.join('\n')).toContain('Gain an additional Weapon Set');
    const b = buildFor(1);
    b.tree.treeVersion = officialTree.version;
    b.tree.allocatedNodeIds = [MANIFOLD_MASTER_NODE_ID];
    b.ascendancyId = manifold.ascendancyId ?? '';
    expect(runCalcSetup(b).db.flag('AdditionalWeaponSet')).toBe(true);
    expect(hasPoe2AdditionalWeaponSet(b)).toBe(true);
    const db = new ModDB();
    applyPoe2PreStatAscendancies(db, new Map(), [{ ...manifold, stats: [] }], 0, 0);
    expect(db.flag('AdditionalWeaponSet')).toBe(true);
  });

  it.each(ALL_WEAPON_SETS)('isolates main-hand, shield, runes and attributes in set %s', set => {
    const b = buildFor(set);
    for (const candidate of ALL_WEAPON_SETS) {
      const main = weapon('main' + candidate, 100 * candidate);
      main.explicits = ['+' + candidate * 10 + ' to Strength'];
      const off = shield('off' + candidate);
      main.runes = ['Adept Rune'];
      off.runes = ['Adept Rune'];
      equip(b, candidate, main, off);
    }
    const only = structuredClone(b);
    only.equipped = Object.fromEntries(Object.entries(b.equipped).filter(([slot]) =>
      Object.values(getWeaponSlotsForSet(set)).some(activeSlot => activeSlot === slot)));
    const result = calculateBuild(b);
    expect(result.offence.totalDps).toBeGreaterThan(0);
    expect(result.defence.armour).toBeGreaterThanOrEqual(100);
    expect(result.defence.blockChance).toBeGreaterThanOrEqual(25);
    expect(result.offence).toEqual(calculateBuild(only).offence);
    expect(result.defence).toEqual(calculateBuild(only).defence);
    expect(getActiveEquippedItems(b).map(entry => entry.item.id)).toEqual(['main' + set, 'off' + set]);
    const noRunes = structuredClone(only);
    for (const it of Object.values(noRunes.items)) it.runes = [];
    expect(result.defence.dex - calculateBuild(noRunes).defence.dex).toBe(18);
    const conditions = runCalcSetup(b).db.getEvalContext().conditions;
    for (const candidate of ALL_WEAPON_SETS) expect(conditions['WeaponSet' + candidate]).toBe(candidate === set);
  });

  it('keeps an empty Set III unarmed and rejects retired Set III bases', () => {
    const b = buildFor(3);
    equip(b, 1, weapon('first', 1000), shield('firstShield'));
    equip(b, 2, weapon('second', 2000), shield('secondShield'));
    expect(getActiveWeapons(b)).toEqual({ main: undefined, off: undefined });
    expect(getActiveEquippedItems(b)).toEqual([]);
    const empty = buildFor(3);
    expect(calculateBuild(b).offence).toEqual(calculateBuild(empty).offence);
    expect(calculateBuild(b).defence).toEqual(calculateBuild(empty).defence);
    const retired = weapon('retired');
    retired.rawText = 'Rarity: RARE\nSynthetic\nExpert Great Mace';
    equip(b, 3, retired);
    expect(getActiveEquippedItems(b)).toEqual([]);
  });

  it('enforces two-handed off-hand rules and Set III Giant’s Blood', () => {
    const b = buildFor(3);
    const main = weapon('twohand');
    main.weaponStats!.twoHanded = true;
    equip(b, 3, main, shield('shield'));
    const blocked = calculateBuild(b);
    expect(blocked.defence.blockChance).toBe(0);
    b.tree.weaponSet3NodeIds = [31, 34];
    expect(canWieldTwoHandedMartialInOneHand(b)).toBe(true);
    expect(calculateBuild(b).defence.blockChance).toBeGreaterThan(0);
    expect(canWieldTwoHandedMartialInOneHand(withSet(b, 1))).toBe(false);
    expect(canWieldTwoHandedMartialInOneHand(withSet(b, 2))).toBe(false);
  });

  it('applies local weapon and shield runes in Set III without affecting the other sets', () => {
    const b = buildFor(3);
    for (const set of ALL_WEAPON_SETS) equip(b, set, weapon('main' + set), shield('off' + set));
    const baseline = ALL_WEAPON_SETS.map(set => calculateBuild(withSet(b, set)));
    b.items.main3!.runes = ['Iron Rune'];
    b.items.off3!.runes = ['Iron Rune'];
    const result = calculateBuild(b);
    expect(result.offence.hitDps).toBeGreaterThan(baseline[2]!.offence.hitDps);
    expect(result.defence.armour).toBeGreaterThan(baseline[2]!.defence.armour);
    for (const set of [1, 2] as const) {
      expect(calculateBuild(withSet(b, set)).offence).toEqual(baseline[set - 1]!.offence);
      expect(calculateBuild(withSet(b, set)).defence).toEqual(baseline[set - 1]!.defence);
    }
  });

  it('handles Set III focus defences and hand-specific item modifiers', () => {
    const b = buildFor(3);
    const focus = { ...item('focus', ['+17 to Intelligence while in Off Hand']),
      baseName: 'Synthetic Focus', armourStats: { energyShield: 100 } };
    const main = weapon('main');
    main.explicits = ['+23 to Strength while in Main Hand'];
    equip(b, 3, main, focus);
    const active = calculateBuild(b).defence;
    const inactive = calculateBuild(withSet(b, 1)).defence;
    expect(active.energyShield).toBeGreaterThan(inactive.energyShield);
    expect(active.str - inactive.str).toBe(23);
    expect(active.int - inactive.int).toBe(17);
  });

  it.each(ALL_WEAPON_SETS)('isolates exclusive passive branches and socketed jewels in set %s', set => {
    const b = buildFor(set);
    b.tree.weaponSet1NodeIds = [11, 12];
    b.tree.weaponSet2NodeIds = [21, 22];
    b.tree.weaponSet3NodeIds = [31, 32];
    for (const candidate of ALL_WEAPON_SETS) {
      const jewel = item('jewel' + candidate, ['+' + candidate * 7 + ' to Dexterity']);
      b.items[jewel.id] = jewel;
      b.tree.socketedJewels![candidate * 10 + 2] = jewel.id;
      equip(b, candidate, weapon('weapon' + candidate));
    }
    const setup = runCalcSetup(b);
    expect([...setup.activeTreeNodes].sort((a, z) => a - z)).toEqual([1, set * 10 + 1, set * 10 + 2]);
    expect(resolveActiveSocketedJewels(b, tree, setup.activeTreeNodes).map(entry => entry.jewel.id)).toEqual(['jewel' + set]);
    const stripped = structuredClone(b);
    stripped.tree.weaponSet1NodeIds = set === 1 ? [11, 12] : [];
    stripped.tree.weaponSet2NodeIds = set === 2 ? [21, 22] : [];
    stripped.tree.weaponSet3NodeIds = set === 3 ? [31, 32] : [];
    expect(calculateBuild(b).defence).toEqual(calculateBuild(stripped).defence);
    const empty = structuredClone(stripped);
    empty.tree.socketedJewels = {};
    expect(calculateBuild(b).defence.dex - calculateBuild(empty).defence.dex).toBe(set * 7);
    expect(resolveActiveTreeReachability(b, tree, { mode: set }).reachable).toEqual(new Set([1, set * 10 + 1, set * 10 + 2]));
  });

  it('prunes Set III orphans and counts canonical Set III points', () => {
    const b = buildFor(3);
    b.tree.weaponSet3NodeIds = [31, 32, 32, 90];
    expect(resolveActiveTreeNodes(b, tree)).toEqual(new Set([1, 31, 32]));
    for (const set of ALL_WEAPON_SETS) expect(calculateBuild(withSet(b, set)).weaponSet3Points).toBe(2);
    expect(resolveActiveTreeReachability(b, tree, { mode: 0 }).reachable).toEqual(new Set([1]));
  });

  it('computes Set III node-power removal, extension, and batch deltas without mutating other sets', () => {
    const b = buildFor(3);
    equip(b, 3, weapon('main'));
    b.tree.weaponSet1NodeIds = [11, 12];
    b.tree.weaponSet2NodeIds = [21, 22];
    b.tree.weaponSet3NodeIds = [31, 32];
    const before = structuredClone(b);
    const removal = computeNodePower(b, 31);
    expect(removal.isAllocated).toBe(true);
    expect(removal.dpsDelta).toBeLessThan(0);
    const addition = computeNodePower(b, 33);
    expect(addition.isAllocated).toBe(false);
    expect(addition.dpsDelta).toBeGreaterThan(0);
    expect(addition.lifeDelta).toBeGreaterThan(0);
    const batch = computeNodePowerBatch(b, [31, 33]);
    expect(batch.get(31)).toEqual(removal);
    expect(batch.get(33)).toEqual(addition);
    expect(b).toEqual(before);
  });

  it('gates inactive Set III item grants on AdditionalWeaponSet, including both translated unlocks', () => {
    const b = buildFor(1);
    const main = weapon('grant');
    main.explicits = ['Grants Skill: Fireball'];
    equip(b, 3, main);
    expect(discoverGrantedSkills(b, { includeInactive: true })).toEqual([]);
    for (const unlock of ['Gain an additional Weapon Set', '获得额外一个武器组', '獲得額外一個武器組']) {
      b.config.customMods = unlock;
      expect(discoverGrantedSkills(b, { includeInactive: true })).toEqual([
        expect.objectContaining({ slot: 'Weapon 1 Set 3', weaponSets: [3] }),
      ]);
      expect(discoverGrantedSkills(b)).toEqual([]);
    }
    b.config.customMods = '';
    expect(discoverGrantedSkills(withSet(b, 3))).toEqual([
      expect.objectContaining({ slot: 'Weapon 1 Set 3', weaponSets: [3] }),
    ]);
    b.tree.allocatedNodeIds.push(MANIFOLD_MASTER_NODE_ID);
    expect(discoverGrantedSkills(b, { includeInactive: true })).toHaveLength(1);
  });

  it('assigns shared grants to all three sets and exclusive passive grants to Set III', () => {
    const b = buildFor(3);
    b.tree.allocatedNodeIds.push(40);
    b.tree.weaponSet3NodeIds = [31, 41];
    const grants = discoverGrantedSkills(b);
    expect(grants).toContainEqual(expect.objectContaining({ sourceNodeId: 40, weaponSets: [1, 2, 3] }));
    expect(grants).toContainEqual(expect.objectContaining({ sourceNodeId: 41, weaponSets: [3] }));
    expect(discoverGrantedSkills(withSet(b, 1)).some(grant => grant.sourceNodeId === 41)).toBe(false);
    expect(discoverGrantedSkills(withSet(b, 1), { includeInactive: true }).some(grant => grant.sourceNodeId === 41)).toBe(true);
  });

  it('resolves Set III bindings, item-granted skills and cross-set Full DPS with Set III weapons', () => {
    const b = buildFor(3);
    equip(b, 1, weapon('one', 10));
    equip(b, 2, weapon('two', 20));
    equip(b, 3, weapon('three', 300));
    b.skills = [group('first', 'synthetic_ws_attack', [1]), group('third', 'synthetic_ws_attack', [3])];
    b.skills.forEach(skill => { skill.includeInFullDps = true; });
    b.mainSkillGroupId = 'third';
    const own = calculateBuild(b);
    expect(own.offence.fullDps).toBeGreaterThan(0);
    expect(own.offence.fullDpsBreakdown).toHaveLength(1);
    expect(calculateBuild(withSet(b, 1)).offence).toEqual(own.offence);
    for (const slot of ['Weapon 1 Set 3', 'Weapon 2 Set 3'] as const) {
      const granted = { ...b.skills[1]!, slot, weaponSets: [1, 2] as WeaponSetId[] };
      expect(resolveEffectiveWeaponSetForSkill(granted, 1, 'poe2')).toBe(3);
    }
    expect(resolveEffectiveWeaponSetForSkill(b.skills[1], 1, 'poe2')).toBe(3);
    b.mainSkillGroupId = 'first';
    const firstOnlyOut = calculateBuild(withSet(b, 1));
    expect(firstOnlyOut.offence.fullDps).toBeLessThan(own.offence.fullDps!);
    // Without AdditionalWeaponSet while Set I is active, best-DPS picker MUST NOT pick locked Set III
    // group ('third') or its DPS even under a Set I label (C1); with AdditionalWeaponSet unlocked, it promotes 'third' on Set 3.
    const lockedPick = pickBestDpsSkillAndWeaponSet(withSet(b, 1));
    expect(lockedPick.mainSkillGroupId).toBe('first');
    expect(lockedPick.activeWeaponSet).toBe(1);
    expect(lockedPick.totalDps).toBe(firstOnlyOut.offence.totalDps);
    expect(lockedPick.output.offence.fullDps).toBe(firstOnlyOut.offence.fullDps);
    // Also reject a locked Set III item-slot group with weaponSets omitted.
    const itemSlotLocked = withSet(b, 1);
    itemSlotLocked.skills = [
      { ...group('first', 'synthetic_ws_attack', [1]), includeInFullDps: true },
      { ...group('slot_third', 'synthetic_ws_attack'), weaponSets: undefined, slot: 'Weapon 1 Set 3', includeInFullDps: true },
    ];
    const slotLockedPick = pickBestDpsSkillAndWeaponSet(itemSlotLocked);
    expect(slotLockedPick.mainSkillGroupId).toBe('first');
    expect(slotLockedPick.activeWeaponSet).toBe(1);
    expect(slotLockedPick.totalDps).toBe(firstOnlyOut.offence.totalDps);
    expect(slotLockedPick.output.offence.fullDps).toBe(firstOnlyOut.offence.fullDps);
    const unlocked = withSet(b, 1);
    unlocked.config = { ...unlocked.config, customMods: `${unlocked.config.customMods}\nGain an additional Weapon Set` };
    const unlockedPick = pickBestDpsSkillAndWeaponSet(unlocked);
    expect(unlockedPick).toMatchObject({ mainSkillGroupId: 'third', activeWeaponSet: 3 });
    expect(unlockedPick.totalDps).toBe(own.offence.totalDps);
    expect(unlockedPick.output.offence.fullDps).toBe(own.offence.fullDps);
    // Explicitly active Set III remains eligible even without AdditionalWeaponSet.
    const activeThirdPick = pickBestDpsSkillAndWeaponSet(b);
    expect(activeThirdPick).toMatchObject({ mainSkillGroupId: 'third', activeWeaponSet: 3 });
    expect(activeThirdPick.totalDps).toBe(own.offence.totalDps);
    expect(activeThirdPick.output.offence.fullDps).toBe(own.offence.fullDps);
    // Item source slots also isolate groups whose saved set checkboxes are absent.
    const firstOnly = calculateBuild(withSet(b, 1)).offence.fullDps;
    b.skills[1]!.weaponSets = undefined;
    b.skills[1]!.slot = 'Weapon 1 Set 3';
    expect(calculateBuild(withSet(b, 1)).offence.fullDps).toBe(firstOnly);
  });

  it('calculates the discovered item-granted skill from Set III when selected in another set', () => {
    const b = buildFor(3);
    const main = weapon('grant');
    main.explicits = ['Grants Skill: Fireball', '100% increased Spell Damage'];
    equip(b, 3, main);
    const grant = discoverGrantedSkills(b)[0]!;
    expect(grant.gem).toBeDefined();
    b.skills = [group('main', grant.gem!.id, grant.weaponSets)];
    b.skills[0]!.slot = grant.slot;
    b.skills[0]!.gems[0]!.fromItem = true;
    const own = calculateBuild(b);
    expect(own.offence.hitDps).toBeGreaterThan(0);
    expect(calculateBuild(withSet(b, 1)).offence).toEqual(own.offence);
    expect(calculateBuild(withSet(b, 2)).offence).toEqual(own.offence);
  });

  it('gates automatic Set III weapon & best-DPS selection behind AdditionalWeaponSet (upstream GetWeaponSetCount)', () => {
    const b = buildFor(1);
    b.skills = [group('main', 'poe2_swordslash')];
    const sword = weapon('sword', 200);
    sword.weaponStats!.weaponType = 'Sword';
    sword.baseName = 'Synthetic Sword';
    equip(b, 3, sword);
    // Without AdditionalWeaponSet while Set I is active, stored Set III gear must NOT auto-select into Set III.
    expect(hasPoe2AdditionalWeaponSet(b)).toBe(false);
    expect(calculateBuild(b).offence.hitDps).toBe(0);
    expect(pickBestDpsSkillAndWeaponSet(b).activeWeaponSet).not.toBe(3);

    // Once Gain an additional Weapon Set is granted, auto-selection admits Set III,
    // and when Set I holds a weaker compatible sword, best-DPS picker switches to Set III.
    b.config.customMods = 'Gain an additional Weapon Set';
    expect(hasPoe2AdditionalWeaponSet(b)).toBe(true);
    expect(calculateBuild(b).offence.hitDps).toBeGreaterThan(0);
    const weakSword = weapon('weak_sword', 10);
    weakSword.weaponStats!.weaponType = 'Sword';
    weakSword.baseName = 'Synthetic Sword';
    equip(b, 1, weakSword);
    expect(pickBestDpsSkillAndWeaponSet(b).activeWeaponSet).toBe(3);
    // Without the unlock, best-DPS picker must ignore the stronger stored Set III sword.
    const lockedWithWeak = { ...b, config: { ...b.config, customMods: '' } };
    expect(pickBestDpsSkillAndWeaponSet(lockedWithWeak).activeWeaponSet).toBe(1);

    delete b.equipped['Weapon 1'];
    b.skills[0]!.weaponSets = [1, 2];
    expect(calculateBuild(b).offence.hitDps).toBe(0);
    expect(pickBestDpsSkillAndWeaponSet(b).activeWeaponSet).not.toBe(3);
  });

  it('respects all three two-set skill masks ([1,2], [1,3], [2,3]) in resolver and live offence', () => {
    expect(resolveEffectiveWeaponSetForSkill(group('s', 'poe2_spark', [1, 2]), 3, 'poe2')).toBe(1);
    expect(resolveEffectiveWeaponSetForSkill(group('s', 'poe2_spark', [1, 3]), 2, 'poe2')).toBe(1);
    expect(resolveEffectiveWeaponSetForSkill(group('s', 'poe2_spark', [2, 3]), 1, 'poe2')).toBe(2);
    expect(resolveEffectiveWeaponSetForSkill(group('s', 'poe2_spark', [2, 3]), 3, 'poe2')).toBe(3);

    const makeWand = (id: string, incSpellPct: number): Item => {
      const w = weapon(id, 10);
      w.weaponStats!.weaponType = 'Wand';
      w.baseName = 'Withered Wand';
      w.explicits = incSpellPct > 0 ? [`${incSpellPct}% increased Spell Damage`] : [];
      return w;
    };

    const cases: Array<{ mask: WeaponSetId[]; activeSet: WeaponSetId; expectedFallback: WeaponSetId }> = [
      { mask: [1, 2], activeSet: 3, expectedFallback: 1 },
      { mask: [1, 3], activeSet: 2, expectedFallback: 1 },
      { mask: [2, 3], activeSet: 1, expectedFallback: 2 },
    ];
    for (const { mask, activeSet, expectedFallback } of cases) {
      const b = buildFor(activeSet);
      b.config.customMods = 'Gain an additional Weapon Set';
      for (const setId of ALL_WEAPON_SETS) {
        // Put the big Spell Damage bonus ONLY on the excluded activeSet to prove it never leaks.
        equip(b, setId, makeWand(`w_${setId}`, setId === activeSet ? 150 : setId * 10));
      }
      b.skills = [group('spark', 'poe2_spark', mask)];
      const maskedOut = calculateBuild(b);
      const fallbackBaseline = calculateBuild({ ...withSet(b, expectedFallback), skills: [group('spark', 'poe2_spark', [expectedFallback])] });
      const activeControl = calculateBuild({ ...b, skills: [group('spark', 'poe2_spark', [1, 2, 3])] });
      expect(maskedOut.offence.totalDps).toBe(fallbackBaseline.offence.totalDps);
      expect(activeControl.offence.totalDps).toBeGreaterThan(maskedOut.offence.totalDps);
    }
  });

  it('gates Ferocious Roar automatic Set III Talisman & warcry passive selection behind AdditionalWeaponSet (C2)', () => {
    const b = buildFor(1);
    const mace = weapon('m1', 100);
    mace.weaponStats!.weaponType = 'Mace';
    mace.weaponStats!.attacksPerSecond = 2.0;
    mace.baseName = 'Wooden Club';
    const talisman = weapon('t3', 50);
    talisman.weaponStats!.weaponType = 'Talisman';
    talisman.baseName = 'Ashbark Talisman';
    equip(b, 1, mace);
    equip(b, 3, talisman);
    b.tree.weaponSet3NodeIds = [31, 42];
    b.config.enemyIsBoss = 'Pinnacle';
    b.skills = [
      group('main', 'poe2_boneshatter', [1]),
      {
        id: 'cry',
        label: 'Infernal Cry',
        enabled: true,
        gems: [
          { instanceId: 'ic', gemId: 'poe2_infernallcry', level: 20, quality: 0, enabled: true },
          { instanceId: 'roar', gemId: 'poe2_ferociousroar', level: 20, quality: 20, enabled: true },
        ],
      },
    ];
    b.mainSkillGroupId = 'main';
    // Strip stored Set III Talisman + Set III warcry node to establish pure Set I control.
    const stripped = buildFor(1);
    equip(stripped, 1, mace);
    stripped.config.enemyIsBoss = 'Pinnacle';
    stripped.skills = b.skills;
    stripped.mainSkillGroupId = 'main';

    // Without AdditionalWeaponSet, stored Set III Talisman & warcry passive must NOT be selected by Ferocious Roar.
    const lockedOut = calculateBuild(b);
    const strippedOut = calculateBuild(stripped);
    expect(lockedOut.offence.totalDps).toBe(strippedOut.offence.totalDps);

    // Once Gain an additional Weapon Set is granted, Ferocious Roar admits the Set III Talisman
    // (+40% CDR from Q20 Roar quality) AND Set III exclusive Warcry CDR passive (node 42).
    const unlockedNoWarcryPassive = {
      ...b,
      tree: { ...b.tree, weaponSet3NodeIds: [31] },
      config: { ...b.config, customMods: `${b.config.customMods}\nGain an additional Weapon Set` },
    };
    const unlockedWithWarcryPassive = {
      ...b,
      config: { ...b.config, customMods: `${b.config.customMods}\nGain an additional Weapon Set` },
    };
    const unlockedNoNodeOut = calculateBuild(unlockedNoWarcryPassive);
    const unlockedFullOut = calculateBuild(unlockedWithWarcryPassive);
    expect(unlockedNoNodeOut.offence.totalDps).toBeGreaterThan(lockedOut.offence.totalDps);
    expect(unlockedFullOut.offence.totalDps).toBeGreaterThan(unlockedNoNodeOut.offence.totalDps);

    // Locked [3] or [3, 2] Infernal Cry masks (without Ferocious Roar) must also isolate Set III warcry passives.
    const lockedMask32 = {
      ...b,
      skills: [
        group('main', 'poe2_boneshatter', [1]),
        {
          id: 'cry_locked_3',
          label: 'Locked Set III Cry',
          enabled: true,
          weaponSets: [3] as (1 | 2 | 3)[],
          gems: [{ instanceId: 'ic0', gemId: 'poe2_infernallcry', level: 20, quality: 0, enabled: true }],
        },
        {
          id: 'cry_32',
          label: 'Cry 3/2',
          enabled: true,
          weaponSets: [3, 2] as (1 | 2 | 3)[],
          gems: [{ instanceId: 'ic2', gemId: 'poe2_infernallcry', level: 20, quality: 0, enabled: true }],
        },
      ],
    };
    expect(calculateBuild(lockedMask32).offence.totalDps).toBe(strippedOut.offence.totalDps);
  });

  it('reserves Spirit only in Set III and resolves its item-granted off-hand requirements', () => {
    const b = buildFor(3);
    equip(b, 3, weapon('main'), shield('off'));
    b.config.customMods += '\n+100 to Spirit';
    const buff = group('spirit', 'synthetic_ws_spirit', [3]);
    b.skills.push(buff);
    expect(calculateBuild(b).defence.spiritReserved).toBe(30);
    for (const set of [1, 2] as const) expect(calculateBuild(withSet(b, set)).defence.spiritReserved).toBe(0);
    const def = getGemById('poe2', buff.gems[0]!.gemId)!;
    buff.slot = 'Weapon 2 Set 3';
    buff.gems[0]!.fromItem = true;
    expect(spiritSkillAvailability(b, buff, buff.gems[0]!, def)).toBeUndefined();
    expect(spiritSkillAvailability(withSet(b, 1), buff, buff.gems[0]!, def)).toBe('inactive_weapon_set');
    b.items.main!.weaponStats!.twoHanded = true;
    expect(meetsPoe2SkillWeaponRequirement(b, buff, buff.gems[0]!, def, 3)).toBe(false);
    b.tree.weaponSet3NodeIds = [31, 34];
    expect(meetsPoe2SkillWeaponRequirement(b, buff, buff.gems[0]!, def, 3)).toBe(true);
  });

  it('isolates Set III passives from direct character JSON imports in Set I and Set II calculation', () => {
    const imported = parseCharacterJsonToBuild({
      game: 'poe2',
      itemsJson: {
        character: {
          name: 'ExampleHero',
          class: 'Mercenary',
          level: 90,
          passives: {
            hashes: [50986],
            specialisations: { set3: [59779] },
          },
          equipment: [],
        },
      },
    });
    expect(imported.tree.allocatedNodeIds).not.toContain(59779);
    expect(imported.tree.weaponSet3NodeIds).toEqual([59779]);
    const officialTree = getTreeForGame('poe2', imported.tree.treeVersion);
    expect(resolveActiveTreeNodes({ ...imported, activeWeaponSet: 1 }, officialTree).has(59779)).toBe(false);
    expect(resolveActiveTreeNodes({ ...imported, activeWeaponSet: 2 }, officialTree).has(59779)).toBe(false);
    expect(resolveActiveTreeNodes({ ...imported, activeWeaponSet: 3 }, officialTree).has(59779)).toBe(true);
    const set1Armour = calculateBuild({ ...imported, activeWeaponSet: 1 }).defence.armour;
    const set2Armour = calculateBuild({ ...imported, activeWeaponSet: 2 }).defence.armour;
    const set3Armour = calculateBuild({ ...imported, activeWeaponSet: 3 }).defence.armour;
    expect(set1Armour).toBe(set2Armour);
    expect(set3Armour).toBeGreaterThan(set1Armour);
  });

  it('projects inactive Set III gem bonuses without leaking active-set bonuses', () => {
    const b = buildFor(1);
    const one = weapon('one');
    const three = weapon('three');
    one.explicits = ['+2 to Level of all Spell Skills'];
    three.explicits = ['+5 to Level of all Spell Skills'];
    equip(b, 1, one);
    equip(b, 3, three);
    const setup = runCalcSetup(b);
    const projected = buildInactiveWeaponSetGemBonusDb(b, setup.db, 3);
    expect(projected.sum('BASE', 'GemLevel:spell')).toBe(5);
    expect(setup.db.sum('BASE', 'GemLevel:spell')).toBe(2);
  });
});

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Build, EquipmentSlotId, Item, SkillGroup, WeaponBaseStats } from '@webpob/core';
import {
  createEmptyBuild,
  hydrateCompactTree,
  registerGemsData,
  registerTreeData,
  type CompactGemsPayload,
  type CompactTreePayload,
} from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { computePoe2MinionRevivalTime } from '../minionOffenceEngine.js';
import { resolveTrapMineLimit } from '../calcOffence.js';

const readJson = <T,>(name: string): T =>
  JSON.parse(readFileSync(new URL(`../../../../apps/web/public/data/${name}`, import.meta.url), 'utf8')) as T;

const treePayload = readJson<CompactTreePayload>('poe2-tree-1_0.json');
const gemsPayload = readJson<CompactGemsPayload>('poe2-gems.json');
const uniquesPayload = readJson<{ uniques: Array<{ en: string; e: string[] }> }>('poe2-uniques.json');
const tree1_0 = hydrateCompactTree(treePayload);

beforeAll(() => {
  registerTreeData(tree1_0);
  registerGemsData('poe2', gemsPayload);
});

afterAll(() => {
  // Keep global registries clean if other files re-register; poe2 1_0 is canonical.
});

function makeWeapon(
  id: string,
  name: string,
  weaponType: NonNullable<WeaponBaseStats['weaponType']>,
  minDmg = 40,
  maxDmg = 60,
  aps = 1.4,
  crit = 5,
): Item {
  return {
    id,
    name,
    baseName: name,
    rarity: 'NORMAL',
    slotType: 'Weapon 1',
    quality: 0,
    implicits: [],
    explicits: [],
    rawText: `Rarity: Normal\n${name}\n${weaponType}`,
    weaponStats: {
      physicalMin: minDmg,
      physicalMax: maxDmg,
      attacksPerSecond: aps,
      critChance: crit,
      weaponType,
      twoHanded: weaponType === 'Bow' || weaponType === 'Crossbow' || weaponType === 'Quarterstaff',
    },
  };
}

function makeShield(id: string): Item {
  return {
    id,
    name: 'Splintered Tower Shield',
    baseName: 'Splintered Tower Shield',
    rarity: 'NORMAL',
    slotType: 'Weapon 2',
    quality: 0,
    implicits: [],
    explicits: [],
    rawText: 'Rarity: Normal\nSplintered Tower Shield\nTower Shield',
    armourStats: { armour: 60, blockChance: 25 },
  };
}

function makeSkillGroup(
  id: string,
  gemIds: string[],
  opts: { level?: number; count?: number; weaponSets?: Array<1 | 2 | 3> } = {},
): SkillGroup {
  return {
    id,
    label: id,
    enabled: true,
    includeInFullDps: true,
    ...(opts.weaponSets ? { weaponSets: opts.weaponSets } : {}),
    gems: gemIds.map((gemId, idx) => ({
      instanceId: `${id}_g${idx}`,
      gemId,
      level: idx === 0 ? (opts.level ?? 20) : 1,
      quality: 0,
      enabled: true,
      ...(idx === 0 && opts.count !== undefined ? { count: opts.count } : {}),
    })),
  };
}

function makeBuild(opts: {
  level?: number;
  nodes?: number[];
  skills?: SkillGroup[];
  mainSkillGroupId?: string;
  items?: Record<string, Item>;
  equipped?: Partial<Record<EquipmentSlotId, string>>;
  customMods?: string;
  config?: Partial<Build['config']>;
} = {}): Build {
  const base = createEmptyBuild('poe2');
  const skills = opts.skills ?? [makeSkillGroup('main', ['poe2_icenova'])];
  // Connect requested nodes through the tree by placing a direct path or using them as custom-allocated
  // with class start; for isolated notable checks, allocate class start + node (or use tree.nodes directly
  // via nodeStats in customMods when testing isolated notables without 40 travel nodes).
  return {
    ...base,
    level: opts.level ?? 90,
    tree: {
      ...base.tree,
      treeVersion: '1_0',
      allocatedNodeIds: [47175, ...(opts.nodes ?? [])],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      weaponSet3NodeIds: [],
      masteryEffects: {},
      socketedJewels: {},
    },
    skills,
    mainSkillGroupId: opts.mainSkillGroupId ?? skills[0]!.id,
    items: opts.items ?? {},
    equipped: opts.equipped ?? {},
    config: {
      ...base.config,
      enemyIsBoss: 'None',
      enemyShocked: false,
      shockValue: 0,
      enemyFireResist: 0,
      enemyColdResist: 0,
      enemyLightningResist: 0,
      enemyChaosResist: 0,
      enemyArmour: 0,
      enemyEvasion: 0,
      customMods: opts.customMods ?? '',
      ...(opts.config ?? {}),
    },
  };
}

const realNodeMods = (...ids: number[]): string =>
  ids.flatMap(id => tree1_0.nodes[id]?.stats ?? []).join('\n');

const active = (id: string, skillTypes: string[] = [], tags: string[] = []) => ({ id, skillTypes, tags }) as any;

describe('PoE 2 Sync #37 runtime helpers', () => {
  it('uses the 15 second companion revival baseline and scales revival speed', () => {
    const db = new ModDB();
    expect(computePoe2MinionRevivalTime('poe2', active('poe2_tamebeast'), db, 0, 0)).toBe(15);
    db.addMod({ name: 'MinionReviveSpeed', type: 'INC', value: 50, flags: 0, keywordFlags: 0, source: 'test' });
    expect(computePoe2MinionRevivalTime('poe2', active('poe2_tamebeast'), db, 0, 0)).toBe(10);
  });

  it('honours explicit normal minion revival overrides and 7.5s default', () => {
    const db = new ModDB();
    expect(computePoe2MinionRevivalTime('poe2', active('poe2_generic_minion', ['CreatesMinion', 'HasReservation']), db, 0, 0)).toBe(7.5);
    db.addMod({ name: 'BaseReviveTime', type: 'OVERRIDE', value: 12, flags: 0, keywordFlags: 0, source: 'test' });
    expect(computePoe2MinionRevivalTime('poe2', active('poe2_skeletalwarrior', ['CreatesMinion', 'HasReservation']), db, 0, 0)).toBe(12);
  });

  it('does not create a revival timer for ordinary skills', () => {
    expect(computePoe2MinionRevivalTime('poe2', active('poe2_fireball', ['Spell']), new ModDB(), 0, 0)).toBeUndefined();
  });

  it('keeps absent PoE 2 trap/mine constants at zero', () => {
    expect(resolveTrapMineLimit('poe2', undefined, undefined)).toBe(0);
    expect(resolveTrapMineLimit('poe2', 4, undefined)).toBe(4);
    expect(resolveTrapMineLimit('poe1', undefined, 0)).toBe(15);
  });
});

describe('PoE 2 Sync #37 end-to-end calculation integration', () => {
  it('applies In Your Face and Viciousness within 2m only, and ignores spells', () => {
    const club = makeWeapon('club', 'Wooden Club', 'Mace', 50, 50, 1.2);
    const baseClose = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_rollingslam'])],
      items: { club },
      equipped: { 'Weapon 1': 'club' },
      config: { rawInputs: { enemyDistance: 20 } },
    }));
    const withInYourFaceClose = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_rollingslam'])],
      items: { club },
      equipped: { 'Weapon 1': 'club' },
      customMods: realNodeMods(57379, 8800),
      config: { rawInputs: { enemyDistance: 20 } },
    }));
    const withInYourFaceFar = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_rollingslam'])],
      items: { club },
      equipped: { 'Weapon 1': 'club' },
      customMods: realNodeMods(57379, 8800),
      config: { rawInputs: { enemyDistance: 21 } },
    }));
    expect(withInYourFaceClose.offence.averageHit).toBeGreaterThan(baseClose.offence.averageHit * 1.4);
    expect(withInYourFaceFar.offence.averageHit).toBeCloseTo(baseClose.offence.averageHit, 1);

    const spellBase = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_fireball'])],
      config: { rawInputs: { enemyDistance: 20 } },
    }));
    const spellWithMeleeNode = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_fireball'])],
      customMods: realNodeMods(57379, 8800),
      config: { rawInputs: { enemyDistance: 20 } },
    }));
    expect(spellWithMeleeNode.offence.averageHit).toBeCloseTo(spellBase.offence.averageHit, 2);

    const viciousClose = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_rollingslam'])],
      items: { club },
      equipped: { 'Weapon 1': 'club' },
      customMods: realNodeMods(65193),
      config: { rawInputs: { enemyDistance: 20, multiplierNearbyEnemies: 4 } },
    }));
    const viciousFar = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_rollingslam'])],
      items: { club },
      equipped: { 'Weapon 1': 'club' },
      customMods: realNodeMods(65193),
      config: { rawInputs: { enemyDistance: 21, multiplierNearbyEnemies: 4 } },
    }));
    expect(viciousClose.offence.speed).toBeGreaterThan(baseClose.offence.speed);
    expect(viciousFar.offence.speed).toBeCloseTo(baseClose.offence.speed, 2);
  });

  it('ramps Sniper critical damage bonus at 3.5m / 5.25m / 7m for arrows and ignores spells', () => {
    const bow = makeWeapon('bow', 'Crude Bow', 'Bow', 50, 50, 1.2, 5);
    const atDist = (enemyDistance: number, skillId = 'poe2_lightningarrow') => calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', [skillId])],
      items: { bow },
      equipped: { 'Weapon 1': 'bow' },
      customMods: realNodeMods(11526),
      config: { rawInputs: { enemyDistance } },
    }));
    expect(atDist(35).offence.critMultiplier).toBe(200);
    expect(atDist(52.5).offence.critMultiplier).toBe(225);
    expect(atDist(70).offence.critMultiplier).toBe(250);
    expect(atDist(70, 'poe2_fireball').offence.critMultiplier).toBe(200);
  });

  it('scopes Ancestral Artifice to melee attack totems and Artillery Strike to ballistas', () => {
    const club = makeWeapon('club', 'Wooden Club', 'Mace', 50, 50);
    const xbow = makeWeapon('xbow', 'Makeshift Crossbow', 'Crossbow', 50, 50);
    const limit = (skillId: string, customMods: string, item?: Item) => calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', [skillId])],
      ...(item ? { items: { w: item }, equipped: { 'Weapon 1': 'w' } } : {}),
      customMods,
    })).offence.activeTotemLimit;

    expect(limit('poe2_shockwavetotem', '', club)).toBe(1);
    expect(limit('poe2_shockwavetotem', realNodeMods(26339), club)).toBe(2);
    expect(limit('poe2_shockwavetotem', realNodeMods(58817), club)).toBe(1);

    expect(limit('poe2_artilleryballista', '', xbow)).toBe(1);
    expect(limit('poe2_artilleryballista', realNodeMods(58817), xbow)).toBe(2);
    expect(limit('poe2_artilleryballista', realNodeMods(26339), xbow)).toBe(1);

    expect(limit('poe2_darkeffigy', '')).toBe(1);
    expect(limit('poe2_darkeffigy', realNodeMods(26339))).toBe(1);
    expect(limit('poe2_darkeffigy', realNodeMods(58817))).toBe(1);

    // Ancestral Bond (100% more ActiveTotemLimit) scales both base and Ancestral Artifice
    const ancestralBond = Object.values(tree1_0.nodes).find(n => n.name.en === 'Ancestral Bond');
    expect(ancestralBond).toBeDefined();
    const bondMods = ancestralBond!.stats.join('\n');
    expect(limit('poe2_shockwavetotem', bondMods, club)).toBe(2);
    expect(limit('poe2_shockwavetotem', `${bondMods}\n${realNodeMods(26339)}`, club)).toBe(4);
  });

  it('grants Crystallised Immunities only for strict Red/Green/Blue support majority and none on ties', () => {
    const check = (supports: string[]) => calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_fireball', ...supports])],
      customMods: realNodeMods(5332),
    })).defence;

    const red = check(['poe2_brutalitysupport', 'poe2_ragesupport', 'poe2_blindsupport']);
    expect(red.igniteImmune).toBe(true);
    expect(red.igniteAvoidChance).toBe(100);
    expect(red.shockImmune).toBe(false);
    expect(red.chillImmune).toBe(false);

    const green = check(['poe2_blindsupport', 'poe2_rapidattackssupport', 'poe2_brutalitysupport']);
    expect(green.shockImmune).toBe(true);
    expect(green.shockAvoidChance).toBe(100);
    expect(green.igniteImmune).toBe(false);
    expect(green.chillImmune).toBe(false);

    const blue = check(['poe2_rapidcastingsupport', 'poe2_magnifiedareasupport', 'poe2_brutalitysupport']);
    expect(blue.chillImmune).toBe(true);
    expect(blue.chillAvoidChance).toBe(100);
    expect(blue.igniteImmune).toBe(false);
    expect(blue.shockImmune).toBe(false);

    const tied = check(['poe2_brutalitysupport', 'poe2_blindsupport']);
    expect(tied.igniteImmune).toBe(false);
    expect(tied.shockImmune).toBe(false);
    expect(tied.chillImmune).toBe(false);

    // Blue majority must prevent self-Chill from slowing cast speed or movement speed
    const blueUnchilled = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_fireball', 'poe2_rapidcastingsupport', 'poe2_magnifiedareasupport', 'poe2_brutalitysupport'])],
      customMods: realNodeMods(5332),
      config: { rawInputs: { conditionChilled: false } },
    }));
    const blueChilled = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_fireball', 'poe2_rapidcastingsupport', 'poe2_magnifiedareasupport', 'poe2_brutalitysupport'])],
      customMods: realNodeMods(5332),
      config: { rawInputs: { conditionChilled: true } },
    }));
    const tiedChilled = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_fireball', 'poe2_brutalitysupport', 'poe2_blindsupport'])],
      customMods: realNodeMods(5332),
      config: { rawInputs: { conditionChilled: true } },
    }));
    expect(blueChilled.offence.speed).toBeCloseTo(blueUnchilled.offence.speed, 3);
    expect(blueChilled.defence.movementSpeedPct).toBe(blueUnchilled.defence.movementSpeedPct);
    expect(tiedChilled.offence.speed).toBeLessThan(blueUnchilled.offence.speed);
    expect(tiedChilled.defence.movementSpeedPct).toBeLessThan(blueUnchilled.defence.movementSpeedPct);
  });

  it('applies Climate Change extra fire damage only when enemy is Frozen', () => {
    const unfrozen = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_icenova'])],
      customMods: realNodeMods(4627),
      config: { rawInputs: { conditionEnemyFrozen: false } },
    }));
    const frozen = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_icenova'])],
      customMods: realNodeMods(4627),
      config: { rawInputs: { conditionEnemyFrozen: true } },
    }));
    expect(unfrozen.offence.damageByType.Fire.average).toBe(0);
    expect(frozen.offence.damageByType.Fire.average).toBeGreaterThan(0);
    expect(frozen.offence.damageByType.Fire.average).toBeCloseTo(frozen.offence.damageByType.Cold.average * 0.25, 0);
  });

  it('computes Resonating Shield blocking movement speed (50% -> 62.5%) and Fire/Cold skill penalty scopes', () => {
    const shield = makeShield('shield');
    const baseShield = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_resonatingshield'])],
      items: { shield },
      equipped: { 'Weapon 2': 'shield' },
    }));
    const reducedShield = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_resonatingshield'])],
      items: { shield },
      equipped: { 'Weapon 2': 'shield' },
      customMods: realNodeMods(16620, 21161, 58088),
    }));
    expect(baseShield.offence.movementSpeedWhileUsingSkillPercent).toBe(50);
    expect(reducedShield.offence.movementSpeedWhileUsingSkillPercent).toBe(62.5);

    const iceBase = calculateBuild(makeBuild({ skills: [makeSkillGroup('main', ['poe2_icenova'])] }));
    const iceWithBlock = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_icenova'])],
      customMods: realNodeMods(16620, 21161, 58088),
    }));
    const iceWithCold = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_icenova'])],
      customMods: realNodeMods(33852), // Flurry: 5% reduced for Cold skills
    }));
    const iceWithFire = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_icenova'])],
      customMods: realNodeMods(14265), // Pyromancer: 5% reduced for Fire skills
    }));
    const fireWithFire = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_fireball'])],
      customMods: realNodeMods(14265),
    }));
    expect(iceBase.offence.movementSpeedWhileUsingSkillPercent).toBe(30);
    expect(iceWithBlock.offence.movementSpeedWhileUsingSkillPercent).toBe(30);
    expect(iceWithFire.offence.movementSpeedWhileUsingSkillPercent).toBe(30);
    expect(iceWithCold.offence.movementSpeedWhileUsingSkillPercent).toBe(33.5);
    expect(fireWithFire.offence.movementSpeedWhileUsingSkillPercent).toBe(33.5);
  });

  it('uses Twister 1.0s hit interval so hit DPS equals single-hit average damage', () => {
    const spear = makeWeapon('spear', 'Hunting Spear', 'Spear', 60, 100, 1.5);
    const out = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_twister'])],
      items: { spear },
      equipped: { 'Weapon 1': 'spear' },
    }));
    expect(out.offence.averageHit).toBeGreaterThan(0);
    expect(out.offence.hitDps).toBeCloseTo(out.offence.averageHit, 0);
  });

  it('attributes Withering Disintegration Chaos hits to player stacks while preserving minion Withered DoT', () => {
    const baseEd = calculateBuild(makeBuild({
      skills: [
        makeSkillGroup('main', ['poe2_essencedrain']),
        makeSkillGroup('wither', ['poe2_witheringpresence']),
      ],
      customMods: realNodeMods(59451),
      config: { witheredStacks: 0 },
    }));
    const partialPlayer = calculateBuild(makeBuild({
      skills: [
        makeSkillGroup('main', ['poe2_essencedrain']),
        makeSkillGroup('wither', ['poe2_witheringpresence']),
      ],
      customMods: `${realNodeMods(59451)}\n20% increased Withered Magnitude`,
      config: { witheredStacks: 10, witheredStacksFromYou: 4 },
    }));
    const zeroPlayer = calculateBuild(makeBuild({
      skills: [
        makeSkillGroup('main', ['poe2_essencedrain']),
        makeSkillGroup('wither', ['poe2_witheringpresence']),
      ],
      customMods: `${realNodeMods(59451)}\n20% increased Withered Magnitude`,
      config: { witheredStacks: 10, witheredStacksFromYou: 0 },
    }));
    expect(partialPlayer.offence.averageHit / baseEd.offence.averageHit).toBeCloseTo(1.24, 2);
    expect(zeroPlayer.offence.averageHit / baseEd.offence.averageHit).toBeCloseTo(1.0, 2);

    // Pure minion-inflicted Wither (no player Wither source): player Chaos hit stays 1.0x, minion Poison still scales
    const minionOnlyPlayerHit = calculateBuild(makeBuild({
      skills: [
        makeSkillGroup('main', ['poe2_essencedrain']),
        makeSkillGroup('minions', ['poe2_skeletalwarrior', 'poe2_witheringtouchsupport']),
      ],
      mainSkillGroupId: 'main',
      customMods: realNodeMods(59451),
      config: { witheredStacks: 10 },
    }));
    expect(minionOnlyPlayerHit.offence.averageHit / baseEd.offence.averageHit).toBeCloseTo(1.0, 2);

    // Inactive weapon set 2 minion Wither group must NOT suppress active weapon set 1 Essence Drain
    const inactiveSetMinionWither = calculateBuild({
      ...makeBuild({
        skills: [
          makeSkillGroup('main', ['poe2_essencedrain'], { weaponSets: [1] }),
          makeSkillGroup('minions', ['poe2_skeletalwarrior', 'poe2_witheringtouchsupport'], { weaponSets: [2] }),
        ],
        mainSkillGroupId: 'main',
        customMods: realNodeMods(59451),
        config: { witheredStacks: 10 },
      }),
      activeWeaponSet: 1,
    });
    expect(inactiveSetMinionWither.offence.averageHit / baseEd.offence.averageHit).toBeCloseTo(1.5, 2);

    const minionDotNoWither = calculateBuild(makeBuild({
      skills: [makeSkillGroup('minions', ['poe2_skeletalwarrior', 'poe2_witheringtouchsupport'])],
      mainSkillGroupId: 'minions',
      customMods: `${realNodeMods(59451)}\nMinions gain 100% of Physical Damage as Extra Chaos Damage\nMinions have 100% chance to Poison on Hit`,
      config: { witheredStacks: 0 },
    }));
    const minionDotWithWither = calculateBuild(makeBuild({
      skills: [makeSkillGroup('minions', ['poe2_skeletalwarrior', 'poe2_witheringtouchsupport'])],
      mainSkillGroupId: 'minions',
      customMods: `${realNodeMods(59451)}\nMinions gain 100% of Physical Damage as Extra Chaos Damage\nMinions have 100% chance to Poison on Hit`,
      config: { witheredStacks: 10 },
    }));
    expect(minionDotWithWither.offence.poisonDps).toBeGreaterThan(minionDotNoWither.offence.poisonDps * 1.4);
  });

  it('caps Heavy Blade sword AoE, Quarterstaff Attack AoE, non-Minion AoE, and 8s Hazard passives cleanly', () => {
    const sword = makeWeapon('sword', 'Shortsword', 'Sword', 50, 50);
    const bow = makeWeapon('bow', 'Crude Bow', 'Bow', 50, 50);
    const staff = makeWeapon('qstaff', 'Long Quarterstaff', 'Quarterstaff', 50, 50);

    const swordAoe = (kills: number) => calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_earthrend'])],
      items: { sword },
      equipped: { 'Weapon 1': 'sword' },
      customMods: realNodeMods(27290),
      config: { rawInputs: { multiplierKilledRecently: kills } },
    })).offence.areaOfEffectMod;
    expect(swordAoe(0)).toBe(1);
    expect(swordAoe(5)).toBe(1.15);
    expect(swordAoe(15)).toBe(1.3);

    const bowAoe = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_lightningarrow'])],
      items: { bow },
      equipped: { 'Weapon 1': 'bow' },
      customMods: realNodeMods(27290),
      config: { rawInputs: { multiplierKilledRecently: 15 } },
    })).offence.areaOfEffectMod;
    expect(bowAoe).toBe(1);

    const spellWithSwordAoe = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_icenova'])],
      items: { sword },
      equipped: { 'Weapon 1': 'sword' },
      customMods: realNodeMods(27290),
      config: { rawInputs: { multiplierKilledRecently: 15 } },
    })).offence.areaOfEffectMod;
    expect(spellWithSwordAoe).toBe(1);

    // Quarterstaff Attack AoE (node 326): attack gets +8%, spell gets 0%
    const qstaffAttackAoe = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_icestrike'])],
      items: { staff },
      equipped: { 'Weapon 1': 'staff' },
      customMods: realNodeMods(326),
    })).offence.areaOfEffectMod;
    const qstaffSpellAoe = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_icenova'])],
      items: { staff },
      equipped: { 'Weapon 1': 'staff' },
      customMods: realNodeMods(326),
    })).offence.areaOfEffectMod;
    expect(qstaffAttackAoe).toBe(1.08);
    expect(qstaffSpellAoe).toBe(1);

    // Non-minion AoE applies to player Ice Nova but not Skeletal Warrior
    const nonMinionPlayer = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_icenova'])],
      customMods: '20% increased Area of Effect of non-Minion Skills',
    })).offence.areaOfEffectMod;
    const nonMinionSkel = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_skeletalwarrior'])],
      customMods: '20% increased Area of Effect of non-Minion Skills',
    })).offence.areaOfEffectMod;
    expect(nonMinionPlayer).toBe(1.2);
    expect(nonMinionSkel).toBe(1);

    // Escalating Mayhem (42032) + Mechanical Genius (1403): 8s counter independent of 4s Recently counter
    const hazardMods = `${realNodeMods(42032, 1403)}\nRegenerate 100 Life per second\nRegenerate 100 Mana per second`;
    const hazBase = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_fireball'])],
      customMods: hazardMods,
      config: { rawInputs: { multiplierHazardsTriggeredPast8s: 0, multiplierHazardsTriggeredRecently: 0 } },
    }));
    const hazRecentOnly = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_fireball'])],
      customMods: hazardMods,
      config: { rawInputs: { multiplierHazardsTriggeredPast8s: 0, multiplierHazardsTriggeredRecently: 5 } },
    }));
    const hazTwo = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_fireball'])],
      customMods: hazardMods,
      config: { rawInputs: { multiplierHazardsTriggeredPast8s: 2 } },
    }));
    const hazCap = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_fireball'])],
      customMods: hazardMods,
      config: { rawInputs: { multiplierHazardsTriggeredPast8s: 10 } },
    }));
    expect(hazRecentOnly.offence.averageHit).toBeCloseTo(hazBase.offence.averageHit, 2);
    expect(hazRecentOnly.defence.lifeRegen).toBeCloseTo(hazBase.defence.lifeRegen, 2);
    expect(hazRecentOnly.defence.manaRegen).toBeCloseTo(hazBase.defence.manaRegen, 2);

    expect(hazTwo.offence.averageHit / hazBase.offence.averageHit).toBeCloseTo(1.2, 2);
    expect(hazTwo.defence.lifeRegen / hazBase.defence.lifeRegen).toBeCloseTo(1.2, 2);
    expect(hazTwo.defence.manaRegen / hazBase.defence.manaRegen).toBeCloseTo(1.2, 2);

    expect(hazCap.offence.averageHit / hazBase.offence.averageHit).toBeCloseTo(1.5, 2);
    expect(hazCap.defence.lifeRegen / hazBase.defence.lifeRegen).toBeCloseTo(1.3, 2);
    expect(hazCap.defence.manaRegen / hazBase.defence.manaRegen).toBeCloseTo(1.3, 2);
  });

  it('computes Cat O Nine Tails physical thorns from maximum life including single-value and Shapeshifted forms', () => {
    const cat = uniquesPayload.uniques.find(u => u.en === "Cat O' Nine Tails");
    expect(cat).toBeDefined();
    const thornsLine = cat!.e.find(line => /Thorns damage equal to/i.test(line))!;
    expect(thornsLine).toBe('Gain Physical Thorns damage equal to 8% - 12% of maximum Life');

    const bare = (customMods: string, rawInputs?: Record<string, number | boolean | string>) => {
      const b = makeBuild({ level: 10, customMods, ...(rawInputs ? { config: { rawInputs } } : {}) });
      return calculateBuild({ ...b, tree: { ...b.tree, allocatedNodeIds: [] } });
    };
    const baseLifeOut = bare('');
    const plus100Out = bare('+100 to maximum Life');
    const lifeScale = (plus100Out.defence.life - baseLifeOut.defence.life) / 100;
    const deltaTo1000 = Math.round((1000 - baseLifeOut.defence.life) / lifeScale);
    const rangeOut = bare(`+${deltaTo1000} to maximum Life\n${thornsLine}`);
    expect(rangeOut.defence.life).toBe(1000);
    expect(rangeOut.offence.thornsPhysicalMin).toBe(80);
    expect(rangeOut.offence.thornsPhysicalMax).toBe(120);

    const singleOut = bare(`+${deltaTo1000} to maximum Life\nGain Physical Thorns damage equal to 10% of maximum Life`);
    expect(singleOut.offence.thornsPhysicalMin).toBe(100);
    expect(singleOut.offence.thornsPhysicalMax).toBe(100);

    const shapeOff = bare(`+${deltaTo1000} to maximum Life\n${thornsLine} while Shapeshifted`, { conditionShapeshifted: false });
    const shapeOn = bare(`+${deltaTo1000} to maximum Life\n${thornsLine} while Shapeshifted`, { conditionShapeshifted: true });
    expect(shapeOff.offence.thornsPhysicalMin).toBeUndefined();
    expect(shapeOn.offence.thornsPhysicalMin).toBe(80);
    expect(shapeOn.offence.thornsPhysicalMax).toBe(120);
  });

  it('computes Companion (15s -> 10s at +50% speed) and Skeletal Warrior (7.5s -> 5s in v0.26.0) revival timers end-to-end', () => {
    const companionGroup = makeSkillGroup('main', ['poe2_tamebeast']);
    companionGroup.gems[0]!.skillMinion = 'Metadata/Monsters/Werewolves/WerewolfProwler1';
    const companionBase = calculateBuild(makeBuild({
      skills: [companionGroup],
    }));
    const companionFast = calculateBuild(makeBuild({
      skills: [companionGroup],
      customMods: 'Minions Revive 50% faster',
    }));
    const skelBase = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_skeletalwarrior'])],
    }));
    const skelFast = calculateBuild(makeBuild({
      skills: [makeSkillGroup('main', ['poe2_skeletalwarrior'])],
      customMods: 'Minions Revive 50% faster',
    }));
    expect(companionBase.offence.minionRevivalTime).toBe(15);
    expect(companionFast.offence.minionRevivalTime).toBe(10);
    expect(skelBase.offence.minionRevivalTime).toBe(7.5);
    expect(skelFast.offence.minionRevivalTime).toBe(5);
  });
});

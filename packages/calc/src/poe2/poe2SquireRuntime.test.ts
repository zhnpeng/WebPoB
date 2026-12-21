import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type Item, type WeaponBaseStats } from '@webpob/core';
import {
  createEmptyBuild, getGemById, hydrateCompactTree, registerBaseItems, registerGemsData, registerPoe2RunesData, registerTreeData,
} from '@webpob/data';
import { getActiveEquippedItemsSimple } from '../auraAndBuffRuntime.js';
import { getActiveEquippedItems, getActiveWeapons } from '../calcSharedHelpers.js';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { resolveActiveSkill } from '../activeSkillResolver.js';
import { resolvePoe2MetaGemGroup } from '../multiPartAndMetaRuntime.js';
import { hasConfiguredPoe2Companion } from './poe2SpectreOffence.js';
import { resolveSquireEquipment, squireGemAttributes } from './squireRuntime.js';

const gem = (id: string) => getGemById('poe2', id);
beforeAll(() => {
  const data = (name: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8'));
  registerGemsData('poe2', data('gems'));
  registerBaseItems(data('bases'));
  registerPoe2RunesData(data('runes'));
  registerTreeData(hydrateCompactTree(data('tree-1_0')));
});

function knight(): Build {
  const build = createEmptyBuild('poe2');
  build.classId = 'Duelist';
  build.ascendancyId = 'Knight';
  build.level = 90;
  build.tree.allocatedNodeIds = [52006];
  build.config.enemyArmour = 0;
  build.config.enemyIsBoss = 'None';
  build.config.customMods = '+200 to Strength';
  build.skills = [{ id: 'squire', label: 'Summon Squire', enabled: true, mainActiveSkillIndex: 1,
    gems: ['poe2_summonsquire', 'poe2_whirlingassault', 'poe2_tempestbell'].map(gemId =>
      ({ instanceId: gemId, gemId, enabled: true, level: 20, quality: 0 })) }];
  build.mainSkillGroupId = 'squire';
  const player: Item = { id: 'player', name: 'Chronal Sceptre', baseName: 'Chronal Sceptre',
    rarity: 'RARE', quality: 0, slotType: 'Weapon 1', implicits: [], explicits: ['+30 to Strength'] };
  const pillar: Item = { ...player, id: 'pillar', name: 'Pillar of the Caged God', baseName: 'Long Quarterstaff',
    rarity: 'UNIQUE', slotType: 'Squire Weapon 1', explicits: [
      '12% increased Weapon Damage per 10 Strength', '1% increased Attack Speed per 10 Dexterity',
      '1% increased Area of Effect for Attacks per 10 Intelligence',
    ] };
  build.items = { player, pillar };
  build.equipped = { 'Weapon 1': 'player', 'Squire Weapon 1': 'pillar' };
  return build;
}

function squireActor(build: Build) {
  const setup = runCalcSetup(build);
  const { defence } = runCalcDefence(build, setup);
  const { groupMinionDb: db } = resolveActiveSkill({
    build, mainGroup: build.skills[0]!, _defence: defence, squireBridgedSupports: [],
    uniqueGearResult: setup.uniqueGearResult,
    baseBuses: { playerDb: setup.db, enemyDb: setup.auraEnemyDb, minionDb: setup.auraMinionDb },
  });
  return { db, defence };
}

describe('Knight Summon Squire', () => {
  it('evaluates per-attribute and penetration modifiers in the Squire context exactly once', () => {
    const build = knight();
    build.items.pillar!.implicits.push('Attacks with this Weapon Penetrate 25% Elemental Resistances');
    for (const shared of [false, true]) {
      if (shared) build.tree.allocatedNodeIds.push(8791);
      const { db, defence } = squireActor(build);
      const str = 120 + (shared ? defence.str : 0);
      expect(db.getEvalContext().stats).toMatchObject({ Str: str, Dex: 170, Int: 170 });
      expect(db.sum('INC', 'Damage', ModFlag.Attack)).toBe(12 * Math.floor(str / 10));
      expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(17);
      expect(db.sum('INC', 'AreaOfEffect', ModFlag.Attack)).toBe(17);
      expect(db.sum('BASE', 'ElementalPenetration', ModFlag.Attack)).toBe(25);
      expect(db.more('Damage', ModFlag.Attack)).toBeCloseTo(1.4);
    }
  });
  it('selects attacks without energy or trigger diagnostics and counts an active Companion', () => {
    const build = knight();
    const group = build.skills[0]!;
    const meta = resolvePoe2MetaGemGroup(group, gem);
    expect(meta.isSquireMeta).toBe(true);
    expect(meta.energy).toBeUndefined();
    expect(meta.payloadActives.map(({ def }) => def.id)).toEqual(['poe2_whirlingassault', 'poe2_tempestbell']);
    expect(hasConfiguredPoe2Companion(build.skills, 1, gem)).toBe(true);
    group.gems[0]!.gemId = 'SquireCompanionPlayer';
    expect(hasConfiguredPoe2Companion(build.skills, 1, () => undefined)).toBe(true);
    group.gems[0]!.enabled = false;
    expect(hasConfiguredPoe2Companion(build.skills, 1, gem)).toBe(false);
  });

  it('uses actual gem weights and doubles single-attribute requirements', () => {
    const attack = gem('poe2_whirlingassault')!;
    const support = { ...attack, category: 'support' as const, attrWeights: undefined, tags: [], color: 'red' as const };
    expect(squireGemAttributes(20, [attack, gem('poe2_tempestbell')!, support]))
      .toEqual({ Str: 170, Dex: 170, Int: 170 });
  });

  it('counts distinct enabled attacks, warcries and marks for the eight-second damage bonus', () => {
    const build = knight();
    const gems = build.skills[0]!.gems;
    gems[2]!.enabled = false;
    const multiplier = () => squireActor(build).db.more('Damage', ModFlag.Attack);
    expect(multiplier()).toBeCloseTo(1.2);
    gems.push({ ...gems[1]!, instanceId: 'duplicate' });
    expect(multiplier()).toBeCloseTo(1.2);
    gems.push({ ...gems[1]!, instanceId: 'mark', gemId: 'poe2_snipersmark' });
    expect(multiplier()).toBeCloseTo(1.4);
    gems.push({ ...gems[1]!, instanceId: 'cry', gemId: 'poe2_seismiccry' });
    expect(multiplier()).toBeCloseTo(1.6);
    expect(resolvePoe2MetaGemGroup(build.skills[0]!, gem).payloadActives.map(({ def }) => def.id))
      .toEqual(['poe2_whirlingassault', 'poe2_whirlingassault', 'poe2_snipersmark', 'poe2_seismiccry']);
  });

  it('keeps Squire equipment out of player stats and blocks the off hand behind a quarterstaff', () => {
    const build = knight();
    const before = calculateBuild(build);
    const gear: Item = { ...build.items.player!, id: 'gear', baseName: 'Helmet', slotType: 'Helmet',
      explicits: ['+500 to maximum Life', '+100 to Strength', '+60% to Fire Resistance'] };
    build.items.gear = gear;
    build.equipped['Squire Helmet'] = 'gear';
    const after = calculateBuild(build);
    expect(after.defence).toEqual(before.defence);
    expect(after.offence.totalDps).toBeGreaterThan(before.offence.totalDps);
    build.items.shield = { ...gear, id: 'shield', baseName: 'Shield', slotType: 'Weapon 2' };
    build.equipped['Squire Weapon 2'] = 'shield';
    expect(calculateBuild(build).offence.totalDps).toBe(after.offence.totalDps);
    for (const collect of [getActiveEquippedItems, getActiveEquippedItemsSimple]) {
      expect(collect(build).map(({ slot }) => slot)).toEqual(['Weapon 1']);
    }
    expect(getActiveWeapons(build).main).toBe(build.items.player);
  });

  it('uses Pillar and Sturdy Ally for Whirling Assault, independent of player attack stats', () => {
    const build = knight();
    delete build.equipped['Squire Weapon 1'];
    const empty = calculateBuild(build);
    build.equipped['Squire Weapon 1'] = 'pillar';
    const pillar = calculateBuild(build);
    build.tree.allocatedNodeIds.push(8791);
    const shared = calculateBuild(build);
    expect(empty.offence.totalDps).toBe(0);
    expect(pillar.offence.mainSkillName.en).toBe('Whirling Assault');
    expect(pillar.offence.triggerRate).toBeUndefined();
    expect(pillar.offence.totalDps).toBeCloseTo(47.97, 2);
    expect(shared.offence.totalDps).toBeCloseTo(99.88, 2);
    build.items.player!.explicits.push('900% increased Attack Damage', 'Adds 500 to 900 Fire Damage to Attacks');
    expect(calculateBuild(build).offence.totalDps).toBe(shared.offence.totalDps);
    build.skills[0]!.mainActiveSkillIndex = 2;
    expect(calculateBuild(build).offence.mainSkillName.en).toBe('Tempest Bell');
  });

  it('applies an unbaked weapon rune once and removes it when unequipped', () => {
    const build = knight();
    build.items.pillar!.runes = ['Desert Rune'];
    expect(resolveSquireEquipment(build).main?.weaponStats.elementalDamage?.Fire).toEqual([7, 11]);
    expect(calculateBuild(build).offence.totalDps).toBeGreaterThan(47.97);
    delete build.equipped['Squire Weapon 1'];
    expect(calculateBuild(build).offence.totalDps).toBe(0);
  });

  it('applies local damage, Bonded attack damage and ally, companion and minion bonuses', () => {
    const build = knight();
    let damage = calculateBuild(build).offence.totalDps;
    for (const line of ['Adds 50 to 60 Physical Damage', 'Bonded: Adds 30 to 40 Fire Damage to Attacks',
      'Allies in your Presence deal 50% increased Damage', 'Companions deal 50% increased Damage', 'Minions deal 50% increased Damage']) {
      if (line.includes('Adds')) build.items.pillar!.implicits.push(line);
      else build.config.customMods += `\n${line}`;
      const next = calculateBuild(build).offence.totalDps;
      expect(next, line).toBeGreaterThan(damage);
      damage = next;
    }
  });

  it.each(['Talisman', 'Bow', 'Crossbow', 'Sceptre', 'Wand', 'Staff'])('rejects %s', baseName => {
    const build = knight();
    Object.assign(build.items.pillar!, { baseName, weaponStats: {
      weaponType: (baseName === 'Sceptre' ? 'Mace' : baseName) as WeaponBaseStats['weaponType'],
      physicalMin: 500, physicalMax: 600, attacksPerSecond: 2, twoHanded: true, critChance: 5,
    } });
    expect(resolveSquireEquipment(build).main).toBeUndefined();
    expect(calculateBuild(build).offence.totalDps).toBe(0);
  });
});

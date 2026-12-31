// Originally wave12Worker4Poe1DataAmbi.test.ts.
import fs from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type Item } from '@webpob/core';
import { createSamplePoe1Build, getGemsForGame, registerGemsData, setRegisteredGems } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { evaluateAurasAndWatchersEye } from '../clusterAndReservation.js';

import { parseModLine } from "../modParser.js";
import { ModDB } from '../modDb.js';

const gemsPayload = JSON.parse(fs.readFileSync(new URL('../../../../apps/web/public/data/poe1-gems.json', import.meta.url), 'utf8'));

beforeEach(() => registerGemsData('poe1', gemsPayload));

function makeBuild(name: string, customMods = ''): Build {
  const gem = getGemsForGame('poe1').find((def) => def.name.en === name)!;
  const sample = createSamplePoe1Build();
  const weapon: Item = { id: 'weapon', name: 'Synthetic Wand', baseName: 'Driftwood Wand',
    rarity: 'NORMAL', slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    weaponStats: { weaponType: 'Wand', twoHanded: false, physicalMin: 100, physicalMax: 100,
      attacksPerSecond: 1, critChance: 0 } };
  return { ...sample, level: 90, ascendancyId: '', bandit: 'None',
    items: { weapon }, equipped: { 'Weapon 1': 'weapon' }, activeFlaskSlots: {},
    tree: { ...sample.tree, allocatedNodeIds: [], masteryEffects: {}, socketedJewels: {} },
    skills: [{ id: 'main', label: 'Synthetic mechanism', enabled: true,
      gems: [{ instanceId: 'active', gemId: gem.id, level: 20, quality: 20, enabled: true }] }],
    mainSkillGroupId: 'main',
    config: { ...sample.config, enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0,
      enemyFireResist: 0, enemyColdResist: 0, enemyLightningResist: 0, enemyChaosResist: 0,
      usePowerCharges: false, useFrenzyCharges: false, useEnduranceCharges: false,
      onslaught: false, enemyShocked: false, shockValue: 0, enemyChilled: false,
      customMods, rawInputs: {} },
  };
}

function ambidexterity(customMods = ''): Build {
  const build = makeBuild('Dual Strike of Ambidexterity', customMods);
  build.items.weapon!.weaponStats!.weaponType = 'Sword';
  build.items.offhand = { ...build.items.weapon!, id: 'offhand',
    weaponStats: { ...build.items.weapon!.weaponStats!, weaponType: 'Mace', attacksPerSecond: 2 } };
  build.equipped['Weapon 2'] = 'offhand';
  return build;
}

function removeHandBonus() {
  const defs = getGemsForGame('poe1');
  setRegisteredGems('poe1', defs.map((gem) => gem.name.en === 'Dual Strike of Ambidexterity'
    ? { ...gem, qualityCompiledMods: undefined, qualityStats: undefined,
      compiledMods: gem.compiledMods?.filter((mod) => !mod.tags?.some((tag) => tag.type === 'Condition' && tag.var === 'MainHandAttack')),
      levelScaling: undefined } : gem));
}

describe('Wave 5 Worker 4 — attack data defaults and independent weapon rules', () => {
  it('Ambidexterity takes its attack rate from the off-hand weapon', () => {
    const build = ambidexterity();
    const slowMain = calculateBuild(build).offence.speed;
    build.items.weapon!.weaponStats!.attacksPerSecond = 4;
    expect(calculateBuild(build).offence.speed).toBe(slowMain);
    build.items.offhand!.weaponStats!.attacksPerSecond = 1;
    expect(calculateBuild(build).offence.speed / slowMain).toBeCloseTo(0.5, 2);
  });

  it('applies main-hand more damage to only that weapon in a simultaneous dual hit', () => {
    const boosted = calculateBuild(ambidexterity()).offence.averageHit;
    removeHandBonus();
    const ordinary = calculateBuild(ambidexterity()).offence.averageHit;
    // Equal base weapons: main hand gets 50 + 20 quality = 70% more, off hand stays unchanged.
    expect(boosted / ordinary).toBeCloseTo((1.7 + 1) / 2, 2);
  });

  it('globally added flat damage gets one main-hand share and one off-hand share', () => {
    const flat = 'Adds 100 to 100 Physical Damage to Attacks';
    const boostedDelta = calculateBuild(ambidexterity(flat)).offence.averageHit - calculateBuild(ambidexterity()).offence.averageHit;
    removeHandBonus();
    const ordinaryDelta = calculateBuild(ambidexterity(flat)).offence.averageHit - calculateBuild(ambidexterity()).offence.averageHit;
    expect(boostedDelta / ordinaryDelta).toBeCloseTo(1.35, 2);
  });

  it('magnifies aura-granted attack speed by each aura effect before adding the grants', () => {
    const evaluate = (effect: number) => {
      const build = makeBuild('Grace');
      const other = getGemsForGame('poe1').find((gem) => gem.name.en === 'Determination')!;
      build.skills.push({ id: 'other', label: 'Other Aura', enabled: true,
        gems: [{ instanceId: 'other', gemId: other.id, level: 20, quality: 0, enabled: true }] });
      const playerDb = new ModDB();
      playerDb.addMods(parseModLine('Auras from your Skills grant 2% increased Attack and Cast Speed to you and Allies', 'Synthetic', { game: 'poe1' }));
      playerDb.addMod({ name: 'AuraEffect', type: 'INC', value: effect, flags: 0, keywordFlags: 0, source: 'Synthetic' });
      evaluateAurasAndWatchersEye({ build, playerDb, maxMana: 1000 });
      playerDb.setMultiplier('AuraAffectingSelf', 2);
      return playerDb.sum('INC', 'Speed', ModFlag.Attack);
    };
    expect(evaluate(0)).toBe(4);
    expect(evaluate(100)).toBe(8);
  });

  it('applies an enabled Thirst for Blood utility buff to bleeding', () => {
    const build = makeBuild('Lacerate', '100% chance to cause Bleeding on Hit');
    const ordinary = calculateBuild(build).offence.bleedDps;
    const buff = getGemsForGame('poe1').find((gem) => gem.name.en === 'Thirst for Blood')!;
    build.skills.push({ id: 'buff', label: 'Utility buff', enabled: true,
      gems: [{ instanceId: 'buff', gemId: buff.id, level: 1, quality: 0, enabled: true }] });
    expect(calculateBuild(build).offence.bleedDps / ordinary).toBeCloseTo(1.2, 2);
    build.skills[1]!.enabled = false;
    expect(calculateBuild(build).offence.bleedDps).toBe(ordinary);
  });

  it("General's Cry uses only the main hand and rejects Multistrike", () => {
    const build = ambidexterity();
    const cry = getGemsForGame('poe1').find((gem) => gem.name.en === "General's Cry")!;
    build.skills[0]!.gems.push({ instanceId: 'cry', gemId: cry.id, level: 20, quality: 0, enabled: true });
    const ordinary = calculateBuild(build).offence;
    build.items.offhand!.weaponStats!.physicalMin = 10000;
    build.items.offhand!.weaponStats!.physicalMax = 10000;
    build.items.offhand!.weaponStats!.attacksPerSecond = 10;
    const otherOffhand = calculateBuild(build).offence;
    expect(otherOffhand.averageHit).toBe(ordinary.averageHit);
    expect(otherOffhand.speed).toBe(ordinary.speed);
    const multistrike = getGemsForGame('poe1').find((gem) => gem.name.en === 'Multistrike')!;
    build.skills[0]!.gems.push({ instanceId: 'repeat', gemId: multistrike.id, level: 20, quality: 0, enabled: true });
    const invalidRepeat = calculateBuild(build).offence;
    expect(invalidRepeat.averageHit).toBe(otherOffhand.averageHit);
    expect(invalidRepeat.speed).toBe(otherOffhand.speed);
  });
});

import { readFileSync } from 'node:fs';
import type { EquipmentSlotId, Item } from '@webpob/core';
import { createEmptyBuild, registerGemsData, registerTreeData } from '@webpob/data';
import { beforeAll, describe, expect, it } from 'vitest';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';

beforeAll(() => {
  const gems = new URL('../../../../apps/web/public/data/poe1-gems.json', import.meta.url);
  registerGemsData('poe1', JSON.parse(readFileSync(gems, 'utf8')));
  registerTreeData({
    game: 'poe1',
    version: '3_30',
    classStartNodeIds: {},
    nodes: {
      1: {
        id: 1, name: { en: 'Mind Over Matter', zh: '心灵升华' },
        stats: ['40% of Damage is taken from Mana before Life'], kind: 'keystone', x: 0, y: 0, adjacent: [],
      },
    },
  });
});

function fixture(slot: EquipmentSlotId, name: string, baseName: string, explicits: string[], localizedNames?: Partial<Item>) {
  const build = createEmptyBuild('poe1');
  const item: Item = { id: 'unique', name, baseName, rarity: 'UNIQUE', slotType: slot, quality: 0,
    armourStats: { energyShield: 50 }, implicits: [], explicits, ...localizedNames };
  build.level = 20;
  build.tree.treeVersion = '3_30';
  build.tree.allocatedNodeIds = [];
  build.equipped[slot] = item.id;
  build.items[item.id] = item;
  build.config.enemyIsBoss = 'None';
  build.config.customMods = '100% increased maximum Mana';
  build.skills = [{ id: 'arc', label: 'Arc', enabled: true,
    gems: [{ instanceId: 'arc', gemId: 'poe1_arc', level: 1, quality: 0, enabled: true }] }];
  build.mainSkillGroupId = 'arc';
  return build;
}

const cloak = (name: string, explicits: string[], localizedNames?: Partial<Item>) =>
  fixture('Body Armour', name, 'Lacquered Garb', explicits, localizedNames);
const cloakEn = ['Mind Over Matter', '10% of Damage is taken from Mana before Life', '+110 to maximum Mana'];
const cloakCn = ['心灵升华', '10% 的伤害优先从魔力扣除', '+110 最大魔力'];

describe('PoE 1 localized Mind Over Matter and Transfiguration of Mind', () => {
  it('uses the Cloak keystone and explicit in all three languages', () => {
    const english = calculateBuild(cloak('Cloak of Defiance', cloakEn)).defence;
    const simplified = calculateBuild(cloak('卫道之袍', cloakCn)).defence;
    const traditional = calculateBuild(cloak(
      'Imported unique', ['心靈昇華', '10% 的傷害優先從魔力扣除', '+110 最大魔力'],
      { nameZhTw: '衛道之袍' },
    )).defence;
    expect(english.momPct).toBe(50);
    expect(english.effectiveHitPool).toBeGreaterThan(0);
    for (const localized of [simplified, traditional]) {
      expect(localized).toMatchObject({
        momPct: 50, mana: english.mana, effectiveHitPool: english.effectiveHitPool,
      });
    }
  });

  it('accepts a previously normalized alias and counts the keystone once when allocated on the tree', () => {
    const build = cloak('Imported unique', ['{crafted}TRANSFIGURATION OF MIND', ...cloakEn.slice(1)]);
    expect(calculateBuild(build).defence.momPct).toBe(50);
    build.tree.allocatedNodeIds = [1];
    expect(calculateBuild(build).defence.momPct).toBe(50);
  });

  it('retains the Crown’s Transfiguration of Mind and adds 30% of increased Mana to damage', () => {
    const poolsCn = '最大生命、最大魔力和全局能量护盾提高 20%';
    const crown = (name: string, explicits: string[]) => fixture('Helmet', name, 'Prophet Crown', explicits);
    const baselineBuild = crown('内省之冠', [poolsCn]);
    const baseline = calculateBuild(baselineBuild);
    const manaInc = runCalcSetup(baselineBuild).db.calcStat('Mana').incPct;
    const simplified = calculateBuild(crown('内省之冠', ['心灵升华', poolsCn]));
    const englishKeystone = calculateBuild(crown('Crown of the Inward Eye', ['Transfiguration of Mind', poolsCn]));
    expect(baseline.offence.averageHit).toBeGreaterThan(0);
    expect(manaInc).toBeGreaterThanOrEqual(100);
    expect(simplified.defence.momPct).toBe(0);
    expect(simplified.offence.averageHit).toBe(englishKeystone.offence.averageHit);
    expect(simplified.offence.averageHit / baseline.offence.averageHit)
      .toBeCloseTo(1 + Math.floor(manaInc * 0.3) / 100, 2);
  });
});

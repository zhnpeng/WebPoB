import fs from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, GameId, Item, SkillGroup } from '@webpob/core';
import {
  createSamplePoe1Build, createSamplePoe2Build, getTreeForGame,
  registerGemsData, registerTreeData, type CompactGemsPayload,
} from '@webpob/data';
import { calculateBuild } from './engine.js';

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    const payload = JSON.parse(fs.readFileSync(new URL(
      `../../../apps/web/public/data/${game}-gems.json`, import.meta.url,
    ), 'utf8')) as CompactGemsPayload;
    registerGemsData(game, payload);
  }
});

function bareBuild(game: GameId = 'poe1'): Build {
  const sample = game === 'poe1' ? createSamplePoe1Build() : createSamplePoe2Build();
  return {
    ...sample, ascendancyId: '', bandit: undefined,
    items: {}, equipped: {}, skills: [], activeFlaskSlots: {},
    tree: { ...sample.tree, allocatedNodeIds: [], clusterNodeIds: [],
      masteryEffects: {}, socketedJewels: {}, weaponSet1NodeIds: [], weaponSet2NodeIds: [] },
    config: { ...sample.config, customMods: '', rawInputs: {} },
  };
}

function item(id: string, explicits: string[] = []): Item {
  return { id, name: 'Synthetic Equipment', baseName: 'Synthetic Base',
    rarity: 'RARE', slotType: 'Any', quality: 0, implicits: [], explicits };
}

function group(gemId: string, overrides: Partial<SkillGroup> = {}): SkillGroup {
  return { id: gemId, label: 'Synthetic Skill', enabled: true,
    gems: [{ instanceId: gemId, gemId, level: 8, quality: 0, enabled: true }], ...overrides };
}

describe('Defence pool mechanism regressions', () => {
  it('applies the base Molten Shell global effect while its Vaal effect is disabled', () => {
    const build = bareBuild();
    const skill = group('poe1_vaalmoltenshell');
    skill.gems[0]!.enableGlobal1 = false;
    skill.gems[0]!.enableGlobal2 = true;
    build.skills = [skill];
    expect(calculateBuild(build).defence.armour).toBe(328);
    skill.gems[0]!.enableGlobal2 = false;
    expect(calculateBuild(build).defence.armour).toBe(0);
  });

  it('uses socketed gem levels for Molten Shell armour', () => {
    const build = bareBuild();
    build.items.helmet = item('helmet', ['+2 to Level of Socketed Gems']);
    build.equipped.Helmet = 'helmet';
    build.skills = [group('poe1_moltenshell', { slot: 'Helmet' })];
    // Molten Shell level 10 grants 405 armour, rather than level 8's 328.
    expect(calculateBuild(build).defence.armour).toBe(405);
  });

  it('honours infinite warcry power and Max mode for the Seismic Cry buff', () => {
    const build = bareBuild();
    build.config.customMods = '+100 to Armour\n100% increased Warcry Buff Effect\nWarcries have infinite Power';
    build.config.rawInputs = { warcryMode: 'MAX' };
    build.skills = [group('poe1_seismiccry')];
    expect(calculateBuild(build).defence.armour).toBe(150);
    build.config.customMods = '+100 to Armour\n100% increased Warcry Buff Effect';
    build.config.rawInputs = { warcryMode: 'MAX', multiplierWarcryPower: 10 };
    expect(calculateBuild(build).defence.armour).toBe(120);
  });

  it('counts empty sockets by position and excludes granted skills', () => {
    const build = bareBuild();
    build.items.helmet = { ...item('helmet'), sockets: 'R-R-R-G-G-W-B' };
    build.items.amulet = item('amulet', ['+50 to maximum Life for each Empty Red Socket on any Equipped Item']);
    build.equipped.Helmet = 'helmet';
    build.equipped.Amulet = 'amulet';
    const baseline = calculateBuild(build).defence.life;
    build.skills = [group('poe1_arc', { slot: 'Helmet' }),
      group('poe1_arc', { id: 'granted', slot: 'Helmet', source: 'Item:1:Synthetic Equipment' })];
    // The blue gem occupies the first red socket; the granted skill occupies none.
    expect(calculateBuild(build).defence.life).toBe(baseline - 50);
    build.config.rawInputs = { overrideEmptyRedSockets: 0 };
    expect(calculateBuild(build).defence.life).toBe(baseline - 150);
  });

  it('scales an equipment-granted Massive Shrine with shrine effect', () => {
    const build = bareBuild();
    build.items.belt = item('belt', ['You have Massive Shrine Buff while affected by no Flasks']);
    build.equipped.Belt = 'belt';
    build.config.customMods = '100% increased Effect of Shrine Buffs on you';
    const life = calculateBuild(build).breakdowns.find((row) => row.label === 'Maximum Life')!;
    expect(life.sources).toContainEqual({ source: 'Massive Shrine', type: 'INC', value: 80 });
    expect(life.incPct).toBe(80);
    build.items.helmet = item('helmet', ['You have Lesser Massive Shrine Buff']);
    build.equipped.Helmet = 'helmet';
    const both = calculateBuild(build).breakdowns.find((row) => row.label === 'Maximum Life')!;
    expect(both.incPct).toBe(80);
    expect(both.sources.some((source) => source.source === 'Lesser Massive Shrine')).toBe(false);
  });

  it('prevents per-socket equipment Spirit when Spirit from equipment is disabled', () => {
    const build = bareBuild('poe2');
    const baseTree = getTreeForGame('poe2');
    registerTreeData({ ...baseTree, version: '0_99', nodes: {
      1: { id: 1, name: { en: 'Lead me through Grace...', zh: '降恩的指引' },
        kind: 'notable', x: 0, y: 0, group: 1, orbit: 0, adjacent: [],
        stats: ['Gain 1 Spirit for every 8 Item Energy Shield on Equipped Body Armour',
          'Gain 1 Spirit for every 20 Evasion Rating on Equipped Body Armour',
          'Cannot gain Spirit from Equipment'] },
    } });
    build.tree = { ...build.tree, treeVersion: '0_99', allocatedNodeIds: [1] };
    build.items.body = { ...item('body', ['+10 to Spirit per Socket filled']),
      armourStats: { energyShield: 80, evasion: 200 }, sockets: 'S S', filledSocketCount: 2 };
    build.equipped['Body Armour'] = 'body';
    expect(calculateBuild(build).defence.spirit).toBe(120);
  });

  it('counts active effects granted by supports toward Virtuous Barrier motes', () => {
    const build = bareBuild('poe2');
    build.skills = [group('poe2_virtuousbarrier'), group('poe2_battershoutsupport')];
    const life = calculateBuild(build).breakdowns.find((row) => row.label === 'Maximum Life')!;
    // Three inherent Strength motes plus two from the red support's active effect.
    expect(life.sources).toContainEqual({ source: 'Skill: Virtuous Barrier (Essence of Virtue)',
      type: 'INC', value: 10 });
  });
});

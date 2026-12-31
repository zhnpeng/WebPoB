// Originally wave9Worker1Poe2Finish.test.ts.
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Item } from '@webpob/core';
import { createSamplePoe2Build, getTreeForGame, registerGemsData, registerPoe2RunesData, registerTreeData } from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import { evaluatePoe2UnbakedSocketedRunes } from '../timelessAndTattooRuntime.js';

const runeData = { runes: { 'Synthetic Rune': {
  gloves: { type: 'Rune', localMod: false, isLocalBaked: false, lines: ['8% increased Cast Speed'] },
} } };

beforeAll(() => {
  registerPoe2RunesData(runeData);
  registerGemsData('poe2', { game: 'poe2', count: 6, gems: [
    { id: 'w9_fire', en: 'Synthetic Fire', cat: 'active', color: 'blue', tags: ['spell', 'fire'],
      stypes: ['Spell', 'Damage'], ct: 1, cc: 0, bd: { Fire: [100, 100] } },
    { id: 'w9_exposure', en: 'Synthetic Exposure', cat: 'active', color: 'blue', tags: ['spell'],
      cmods: [{ n: 'FireExposure', t: 'BASE', tg: 'enemy', v: 20 }],
      qmods: [{ n: 'FireExposure', t: 'BASE', tg: 'enemy', v: 0.25 }] },
    { id: 'w9_attack', en: 'Synthetic Channel Attack', cat: 'active', color: 'red',
      tags: ['attack', 'melee', 'channelling'], stypes: ['Attack', 'Melee', 'Channel'],
      am: 100, sdata: { attackTime: 850 } },
    { id: 'w9_cry', en: 'Infernal Cry', cat: 'active', color: 'red', tags: ['warcry', 'buff'],
      stypes: ['Warcry', 'Buff'], ct: 0.8, sdata: { cooldown: 8 },
      cmods: [{ n: 'InfernalExtraFireDamageMultiplier', t: 'BASE', v: 50 }] },
    { id: 'w9_recovery', en: 'Synthetic Recovery', cat: 'support', color: 'green', tags: ['warcry'],
      cmods: [{ n: 'CooldownRecovery', t: 'INC', v: 30 }, { n: 'CooldownRecovery', t: 'MORE', v: -40 }] },
    { id: 'w9_echo', en: 'Echoing Cry', cat: 'support', color: 'red', tags: ['warcry'],
      addTypes: ['SupportedByEchoingCry'] },
  ] });
  const tree = getTreeForGame('poe2');
  registerTreeData({ ...tree, version: 'w9_presence', nodes: { ...tree.nodes,
    900091: { id: 900091, name: { en: 'Synthetic Presence', zh: '测试临近' }, kind: 'small',
      x: 0, y: 0, adjacent: [], stats: ['Enemies in your Presence have Exposure'] },
    900092: { id: 900092, name: { en: 'Synthetic Warcry Recovery', zh: '测试战吼冷却' }, kind: 'small',
      x: 0, y: 0, adjacent: [], stats: ['100% increased Warcry Cooldown Recovery Rate'] },
  } });
});

function buildFor(gemId: string) {
  const build = createSamplePoe2Build();
  build.tree = { ...build.tree, treeVersion: 'w9_presence', allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [] };
  build.activeWeaponSet = 1;
  build.items = {};
  build.equipped = {};
  build.skills = [{ id: 'main', label: 'Synthetic main', enabled: true,
    gems: [{ instanceId: 'main', gemId, enabled: true, level: 20, quality: 0 }] }];
  build.mainSkillGroupId = 'main';
  build.config = { ...build.config, enemyIsBoss: 'Pinnacle', enemyFireResist: 50, enemyColdResist: 0,
    enemyLightningResist: 0, enemyChaosResist: 0, enemyArmour: 0, enemyEvasion: 0,
    enemyShocked: false, shockValue: 0, customMods: '', rawInputs: { enemyDistance: 20 } };
  return build;
}

function runeItem(effect: string): Item {
  return { id: 'rune-gloves', rarity: 'RARE', name: 'Synthetic Gloves', baseName: 'Test Gloves',
    slotType: 'Gloves', quality: 0, localStatsPrecomputed: false, implicits: [], explicits: [effect],
    rawText: 'Rune: Synthetic Rune' };
}

describe('PoE 2 final offence mechanism regressions', () => {
  it.each([['Socketed Items', 8], ['Socketed Augment Items', 16], ['Socketed Runes', 16]])(
    'distinguishes %s wording while expanding rune effects', (wording, expected) => {
      const item = runeItem(`100% increased effect of ${wording}`);
      const result = evaluatePoe2UnbakedSocketedRunes([{ slot: 'Gloves', item }], 'poe2', { datasetRunes: runeData });
      const db = new ModDB();
      db.addMods(result.addedMods);
      for (const entry of result.addedStatLines) db.addMods(parseModLines(entry.lines, entry.source, { game: 'poe2' }));
      expect(db.sum('INC', 'Speed', ModFlag.Spell | ModFlag.Cast)).toBe(expected);
    });

  it.each([['Socketed Items', 8], ['Socketed Augment Items', 16]])(
    'distinguishes %s wording when resolving baked item rune lines', (wording, expected) => {
      const item = runeItem(`100% increased effect of ${wording}`);
      item.implicits = ['{enchant}{rune}8% increased Cast Speed'];
      const resolved = resolveItemEffectiveStats(item, 'poe2');
      expect(resolved.globalImplicits.join('\n')).toContain(`${expected}% increased Cast Speed`);
    });

  it('applies Presence exposure once, respects distance, and scales its area', () => {
    const build = buildFor('w9_fire');
    const baseline = calculateBuild(build).offence.averageHit;
    build.tree.allocatedNodeIds = [900091];
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * 1.3, 2);
    build.config.rawInputs = { enemyDistance: 41 };
    expect(calculateBuild(build).offence.averageHit).toBe(baseline);
    build.config.customMods = '100% increased Presence Area of Effect';
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * 1.3, 2);
  });

  it('combines each skill exposure with quality before choosing the strongest source', () => {
    const build = buildFor('w9_fire');
    const baseline = calculateBuild(build).offence.averageHit;
    build.tree.allocatedNodeIds = [900091];
    build.skills.push({ id: 'exposure', label: 'Synthetic exposure', enabled: true,
      gems: [{ instanceId: 'exposure', gemId: 'w9_exposure', level: 20, quality: 20, enabled: true }] });
    // Presence wins over a 25% skill Exposure. Out of range only the skill contributes.
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * 1.3, 2);
    build.config.rawInputs = { enemyDistance: 41 };
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(baseline * 1.24, 2);
  });

  it('uses weapon attack rate for main-hand channel attacks and compiled warcry recovery', () => {
    const build = buildFor('w9_attack');
    const weapon: Item = { id: 'weapon', rarity: 'RARE', name: 'Synthetic Mace', baseName: 'Test Mace',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
      weaponStats: { weaponType: 'Mace', twoHanded: false, physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0 } };
    build.items = { weapon };
    build.equipped = { 'Weapon 1': 'weapon' };
    const baseline = calculateBuild(build).offence;
    expect(baseline.speed).toBe(1);
    build.config.enemyFireResist = 0;
    build.skills.push({ id: 'cry', label: 'Synthetic cry', enabled: true, weaponSets: [1, 2], gems: [
      { instanceId: 'cry', gemId: 'w9_cry', level: 20, quality: 0, enabled: true },
      { instanceId: 'recovery', gemId: 'w9_recovery', level: 1, quality: 0, enabled: true },
      { instanceId: 'echo', gemId: 'w9_echo', level: 1, quality: 0, enabled: true },
    ] });
    build.tree.weaponSet2NodeIds = [900092];
    const cooldown = Math.ceil((8 / 1.3 / 0.6) / .033) * .033;
    const expected = baseline.averageHit * (1 + .5 * 2 / (cooldown + .8));
    expect(calculateBuild(build).offence.averageHit).toBeCloseTo(expected, 1);
    build.skills[1]!.weaponSets = [2];
    expect(calculateBuild(build).offence.averageHit).toBeGreaterThan(expected);
  });
});

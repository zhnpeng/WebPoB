import fs from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { KeywordFlag, ModFlag, type GameId, type Mod } from '@webpob/core';
import { xmlToBuild } from '@webpob/codec';
import {
  getPassiveMods, getStatMatcher, getTreeForGame, registerPassiveMods, registerStatMatcher, type PassiveStructuredModsPayload,
} from '@webpob/data';
import { calculateBuild, getStructuredPassiveMods, ModDB, parseModLine, parseModLines, poe2PassiveMods } from './index.js';
import { evaluateSpecialUniqueGearMechanics } from './equipmentAndFlasks.js';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';

const skyfall = 'poe2_1_0_issue75_skyfall_comet_hit_lv21';
const arc = 'poe1_geared_spell_arc';
const srs = 'poe1_minion_srs_necromancer';
const readTable = (file: string): PassiveStructuredModsPayload => JSON.parse(fs.readFileSync(
  new URL(`../../../apps/web/public/data/${file}`, import.meta.url), 'utf8'));

beforeAll(() => {
  registerOracleData();
  registerPassiveMods(readTable('poe2-passive-mods.json'));
  registerPassiveMods(readTable('poe2-passive-mods-1_0.json'));
});

function calculate(id: string, line?: string, paste = false) {
  const build = xmlToBuild(snapshots.find(s => s.id === id)!.xml);
  // Keep the fixture's existing mana modifier in both the control and treatment.
  if (line && paste) build.items[build.equipped['Weapon 1']!]!.explicits.push(line);
  else if (line) build.config.customMods = [build.config.customMods, line].filter(Boolean).join('\n');
  const { defence: d, offence: o } = calculateBuild(build);
  return {
    life: d.life, mana: d.mana, energyShield: d.energyShield, armour: d.armour, evasion: d.evasion,
    fireResist: d.fireResist, coldResist: d.coldResist, lightningResist: d.lightningResist,
    totalDps: o.totalDps, minionDps: o.minionOffence?.totalDps ?? 0,
  };
}

type Metric = keyof ReturnType<typeof calculate>;
function assertParity(id: string, lines: readonly [string, string, string], gains: readonly Metric[], paste = false) {
  const baseline = calculate(id);
  const english = calculate(id, lines[0], paste);
  for (const stat of gains) expect(english[stat], stat).toBeGreaterThan(baseline[stat]);
  for (const line of lines.slice(1)) expect(calculate(id, line, paste), line).toEqual(english);
  return { baseline, english };
}

describe('official tree lines through custom mods and pasted item modifiers', () => {
  it.each([false, true])('Skyfall #3894 increases all three pools (paste=%s)', paste => {
    const { baseline, english } = assertParity(skyfall, [
      '3% increased maximum Life, Mana and Energy Shield',
      '生命、魔力和能量护盾上限提高 3%', '增加3%最大生命、魔力和能量護盾',
    ], ['life', 'mana', 'energyShield', 'totalDps', 'minionDps'], paste);
    expect(baseline).toMatchObject({ life: 1250, mana: 3929, energyShield: 56 });
    expect(english).toMatchObject({ life: 1285, mana: 4036, energyShield: 58 });
  });

  it.each([false, true])('Skyfall #1823 scales only helmet energy shield (paste=%s)', paste => {
    const { baseline, english } = assertParity(skyfall, [
      '70% increased Energy Shield from Equipped Helmet',
      '装备头盔的能量护盾提高 70%', '增加70%來自已裝備頭盔的能量護盾',
    ], ['energyShield'], paste);
    expect(baseline.energyShield).toBe(56);
    expect(english).toEqual({ ...baseline, energyShield: 95 });
  });

  it.each([
    [skyfall, '+25 to all Attributes', '+25 全属性', '+25點全部能力值', 'life', true],
    [skyfall, '30% increased Spell Damage', '法术伤害提高 30%', '增加30%法術傷害', 'totalDps', true],
    [skyfall, '40% increased Critical Hit Chance', '暴击率提高 40%', '增加40%暴擊率', 'totalDps', false],
    [skyfall, 'Minions deal 35% increased Damage', '召唤生物的伤害提高 35%', '召喚物增加35%傷害', 'minionDps', true],
    [skyfall, 'Minions have 20% increased Attack and Cast Speed', '召唤生物的攻击和施法速度提高 20%', '召喚物增加20%攻擊與施放速度', 'minionDps', false],
    [skyfall, 'Minions have 25% increased Critical Hit Chance', '召唤生物的暴击率提高 25%', '召喚物增加25%暴擊率', 'minionDps', false],
    [skyfall, '10% increased maximum Mana and Energy Shield', '魔力和能量护盾上限提高 10%', '增加10%最大魔力與能量護盾', 'mana', false],
    [arc, '12% increased maximum Life and Mana', '最大生命和最大魔力提高 12%', '增加 12% 最大生命與魔力', 'mana', false],
    [arc, '10% increased maximum Life and Energy Shield', '生命上限和能量护盾上限提高 10%', '增加 10% 最大生命和能量護盾', 'energyShield', false],
    [arc, '+20 to Strength and Intelligence', '+20 力量和智慧', '+20 點力量與智慧', 'life', true],
    [arc, '25% increased Cast Speed', '施法速度加快 25%', '增加 25% 施放速度', 'totalDps', true],
    [arc, '+30% to Critical Strike Multiplier', '暴击伤害加成 +30%', '+30% 暴擊加成', 'totalDps', false],
    [arc, '40% increased Energy Shield from Equipped Body Armour', '装备胸甲的能量护盾提高 40%', '增加40%已裝備身體護甲的能量護盾', 'energyShield', false],
    [srs, 'Minions have 25% increased Critical Strike Chance', '召唤生物的暴击率提高 25%', '召喚物增加 25% 暴擊率', 'totalDps', false],
  ] as const)('%s — %s', (id, en, cn, tw, stat, paste) => {
    assertParity(id, [en, cn, tw], [stat], paste);
  });

  it.each([arc, skyfall])('%s — elemental resistances on equipment', id => {
    assertParity(id, ['+15% to all Elemental Resistances', '+15% 所有元素抗性', '+15% 全部元素抗性'],
      ['fireResist', 'coldResist', 'lightningResist'], true);
  });
});

describe('game and slot scope survive normalization', () => {
  function database(game: GameId, ...lines: string[]) {
    const db = new ModDB();
    db.addMods(parseModLines(lines, 'Tree: Scope', { game }));
    return db;
  }

  it('retains the shield condition and two-handed melee hit mask after translation', () => {
    const db = database('poe1', '攻击伤害格挡率在持盾牌时 +3%', '持近戰雙手武器時增加 12% 物理傷害');
    expect(db.sum('BASE', 'BlockChance')).toBe(0);
    db.setCondition('UsingShield', true);
    expect(db.sum('BASE', 'BlockChance')).toBe(3);
    const melee = ModFlag.WeaponMelee | ModFlag.Hit;
    expect(db.sum('INC', 'PhysicalDamage', melee | ModFlag.Weapon2H)).toBe(12);
    expect(db.sum('INC', 'PhysicalDamage', melee | ModFlag.Weapon1H)).toBe(0);
    expect(db.sum('INC', 'Damage', melee | ModFlag.Weapon2H)).toBe(0);
  });

  it.each(['poe1', 'poe2'] as const)('cast speed affects spells alone in %s', game => {
    const db = database(game, game === 'poe1' ? '施法速度加快 4%' : '施法速度提高 4%');
    expect(db.sum('INC', 'Speed', ModFlag.Spell)).toBe(4);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(0);
    expect(db.sum('INC', 'Speed', ModFlag.Cast)).toBe(0);
  });

  it('keeps PoE 2 critical bonus, elemental armour, skill and warcry speed and all-attribute semantics', () => {
    const db = database('poe2', '暴击伤害加成提高 15%', '+6% 的护甲同样作用于元素伤害', '技能速度提高 4%', '+3 全属性');
    expect(db.sum('INC', 'CritDamageBonusInc')).toBe(15);
    expect(db.sum('BASE', 'CritMultiplier')).toBe(0);
    expect(db.sum('BASE', 'ArmourAppliesToElementalPct')).toBe(6);
    expect(db.sum('BASE', 'ArmourAppliesToEle')).toBe(0);
    expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(4);
    expect(db.sum('INC', 'Speed', ModFlag.Spell)).toBe(4);
    expect(db.sum('INC', 'WarcrySpeed', 0, KeywordFlag.Warcry)).toBe(4);
    expect(db.sum('INC', 'WarcrySpeed', 0, KeywordFlag.Aura)).toBe(0);
    expect(db.sumOmni('BASE', ['Str', 'Dex', 'Int'])).toBe(3);
    expect(db.sum('BASE', ['Str', 'Dex', 'Int'])).toBe(9);
  });

  it('retains Fissure skill type, including a roll absent from the passive data', () => {
    for (const line of ['产生裂隙的技能伤害提高 37%', '產生裂隙的技能傷害提高 37%']) {
      expect(parseModLine(line, 'Tree: Fissure Damage', { game: 'poe2' })).toMatchObject([
        { name: 'Damage', value: 37, tags: [{ type: 'SkillType', skillType: 'Fissure' }] },
      ]);
    }
  });

  it('uses the Runic Ward stat consumed by calcDefence for all three item languages', () => {
    const english = parseModLine('Gain 45% of maximum Life as Extra maximum Runic Ward', 'Item', { game: 'poe2' });
    expect(english).toMatchObject([{ name: 'LifeGainAsWard', type: 'BASE', value: 45 }]);
    for (const line of ['获得相当于生命上限 45% 的额外符文结界上限', '獲得等同於最大生命45%的額外最大符文結界']) {
      expect(parseModLine(line, 'Item', { game: 'poe2' })).toEqual(english);
    }
  });

  it.each([
    ['Helmet', '头盔', '頭盔'], ['Body Armour', '身体护甲', '身體護甲'], ['Gloves', '手套', '手套'],
    ['Boots', '鞋子', '長靴'], ['Shield', '盾牌', '盾牌'], ['Focus', '法器', '法器'],
  ])('keeps %s defences scoped', (slot, cn, tw) => {
    for (const [stat, zh, traditional] of [
      ['Armour', '护甲', '護甲值'], ['Energy Shield', '能量护盾', '能量護盾'], ['Evasion Rating', '闪避值', '閃避值'],
      ['Armour, Evasion and Energy Shield', '护甲，闪避与能量护盾', '護甲、閃避與能量護盾'],
    ]) {
      const parse = (line: string) => parseModLine(line, 'Test', { game: 'poe2' });
      const expected = parse(`70% increased ${stat} from Equipped ${slot}`);
      expect(expected.length).toBeGreaterThan(0);
      expect(parse(`装备${cn}的${zh}提高 70%`)).toEqual(expected);
      expect(parse(`增加70%來自已裝備${tw}的${traditional}`)).toEqual(expected);
    }
  });

  it('keeps the new PoE 1 item semantics out of PoE 2 parsing', () => {
    expect(parseModLine('You have Diamond Shrine Buff while affected by no Flasks', 'Item', { game: 'poe2' })).toEqual([]);
    expect(parseModLine('Grants Level 20 Summon Triggerbots', 'Item', { game: 'poe2' })).toEqual([]);
  });

  it('retains the PoE 1 Pain Attunement flag', () => {
    expect(parseModLine('Pain Attunement', 'Synthetic', { game: 'poe1' })).toEqual([
      expect.objectContaining({ name: 'PainAttunement', type: 'FLAG', value: true }),
    ]);
  });

  it('passes the game into the influence wrapper before adding the threshold', () => {
    const line = '+25% to Critical Strike Multiplier if 2 Shaper Items are Equipped';
    expect(parseModLine(line, 'Test', { game: 'poe1' })).toMatchObject([
      { name: 'CritMultiplier', value: 25, tags: [{ type: 'Condition', var: 'MultiplierThreshold:ShaperItem:2' }] },
    ]);
    expect(parseModLine(line, 'Test', { game: 'poe2' })).toEqual([]);
  });

  it.each(['poe1', 'poe2'] as const)('%s suffix magnitude preserves thresholds and game restrictions', game => {
    const db = new ModDB();
    evaluateSpecialUniqueGearMechanics([{ slot: 'Ring 1', item: {
      id: 'ring', slotType: 'Ring 1', name: 'Test Ring', baseName: 'Helical Ring', rarity: 'RARE', quality: 0,
      implicits: ['50% increased Suffix Modifier magnitudes'],
      explicits: ['+21 to Strength if 2 Shaper Items are Equipped', '+20% to Critical Strike Multiplier'],
    } }], db, game);
    db.setMultiplier('ShaperItem', 1);
    expect(db.sum('BASE', 'Str')).toBe(0);
    db.setMultiplier('ShaperItem', 2);
    expect(db.sum('BASE', 'Str')).toBe(10);
    expect(db.sum('BASE', 'CritMultiplier')).toBe(game === 'poe1' ? 10 : 0);
  });
});

describe('PoE 2 passive table integrity', () => {
  it('keeps historical and current payloads and does not recover the old #20677', () => {
    expect(getPassiveMods('poe2', '0_5')?.nodes[20677]).toBeDefined();
    expect(poe2PassiveMods(20677, 'Tree: Oath of the Brotherhood', '1.0'))
      .toMatchObject([{ name: 'RemnantEffect', value: 20 }]);
    expect(getStructuredPassiveMods('poe2', 3894, 'Tree', '1_0')?.mods.map(m => m.name))
      .toEqual(expect.arrayContaining(['Life', 'Mana', 'EnergyShield']));
    expect(getStructuredPassiveMods('poe2', 1823, 'Tree', '1_0')?.mods)
      .toContainEqual(expect.objectContaining({ name: 'HelmetEnergyShieldInc', value: 70 }));
  });

  it('matches every live 1.0 passive including multiplicity, flags, conditions and empty nodes', () => {
    const tree = getTreeForGame('poe2', '1_0');
    const table = getPassiveMods('poe2', '1_0')!;
    const keys = new Set([...Object.keys(tree.nodes), ...Object.keys(table.nodes),
      ...Object.keys((table as { extraMods?: object }).extraMods ?? {})]);
    const obsolete = new Set([21279, 28258, 29871, 33215, 44280, 49165, 59064]);
    const tuples = (mods: Mod[]) => mods.map(m => JSON.stringify(
      [m.name, m.type, m.value, m.flags, m.keywordFlags, m.tags ?? [], m.target, m.condition, m.omniDiv],
    )).sort();
    expect(keys.size).toBeGreaterThan(5000);
    for (const key of keys) {
      const node = tree.nodes[Number(key)]!;
      const source = `Tree: ${node.name?.en ?? key}`;
      const live = parseModLines(node.stats, source, { game: 'poe2' });
      const stored = poe2PassiveMods(node.id, source, tree.version);
      expect(tuples(stored), key).toEqual(tuples(live));
      if (obsolete.delete(node.id)) {
        expect([...live, ...stored].filter(m => /Mark|CurseEffect/.test(m.name)), key).toEqual([]);
      }
    }
    expect(obsolete.size).toBe(0);
  });

  it('routes the Chinese minion affix away from the player hit even on Skyfall', () => {
    const control = calculate(skyfall);
    const result = calculate(skyfall, '召唤生物的伤害提高 40%', true);
    expect(result.totalDps).toBe(control.totalDps);
    expect(result.minionDps).toBeGreaterThan(control.minionDps);
  });

  it('retains mixed masks and independent conditional and unconditional grants', () => {
    const original = getStatMatcher('poe2')!;
    registerStatMatcher({ ...original, rules: [
      { p: '测试混合 {0}', l: 'zh', s: 'g', o: [
        { n: 'Damage', t: 'INC', k: 512 }, { n: 'Damage', t: 'INC', k: 513 },
        { n: 'Damage', t: 'INC', k: 512, f: 1 },
      ] },
    ] });
    try {
      expect(parseModLine('测试混合 40', 'Test', { game: 'poe2' })).toMatchObject([
        { name: 'MinionDamage', flags: 0, keywordFlags: 0 },
        { name: 'Damage', flags: 0, keywordFlags: 513 },
        { name: 'Damage', flags: 1, keywordFlags: 512 },
      ]);
    } finally {
      registerStatMatcher(original);
    }
    const db = new ModDB();
    db.addMods(parseModLines(['+21 to Strength', '+21 to Strength if 2 Shaper Items are Equipped'],
      'Tree: Synthetic', { game: 'poe1' }));
    expect(db.sum('BASE', 'Str')).toBe(21);
    db.setMultiplier('ShaperItem', 2);
    expect(db.sum('BASE', 'Str')).toBe(42);
  });
});

// The Web Worker client runs the same counting code in Node when a Worker is unavailable.
describe('paste counts use the same game as calculation', () => {
  it('checks both rulesets in the worker message handler with local official data', async () => {
    const host = { postMessage: vi.fn(), onmessage: null as null | ((event: { data: unknown }) => Promise<void>) };
    vi.stubGlobal('self', host);
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input, 'http://example.test');
      const file = new URL('../../../apps/web/public' + url.pathname, import.meta.url);
      return url.pathname.startsWith('/data/') && fs.existsSync(file)
        ? new Response(fs.readFileSync(file)) : new Response(null, { status: 404 });
    });
    try {
      const worker = '../../../apps/web/src/workers/calc.worker.ts';
      await import(worker);
      for (const id of [arc, skyfall]) {
        const build = xmlToBuild(snapshots.find(snapshot => snapshot.id === id)!.xml);
        const globalLines = ['+25% to Critical Strike Multiplier if 2 Shaper Items are Equipped', 'Pain Attunement'];
        build.items[build.equipped['Weapon 1']!]!.explicits.push(...globalLines);
        await host.onmessage!({ data: { type: 'CHECK_ITEM_PASTE', requestId: 1, build, globalLines } });
        const result = host.postMessage.mock.calls.at(-1)![0];
        expect(result).toMatchObject({ type: 'CHECK_ITEM_PASTE_RESULT', parsedGlobalCount: build.game === 'poe1' ? 2 : 1 });
        expect(result.output.offence.totalDps).toBe(calculateBuild(build).offence.totalDps);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([arc, skyfall])('%s checks Shaper and Pain Attunement in the build ruleset', async id => {
    const client = '../../../apps/web/src/workers/calcWorkerClient.ts';
    const { checkItemPasteInWorker } = await import(client);
    const build = xmlToBuild(snapshots.find(snapshot => snapshot.id === id)!.xml);
    const lines = ['+25% to Critical Strike Multiplier if 2 Shaper Items are Equipped', 'Pain Attunement'];
    build.items[build.equipped['Weapon 1']!]!.explicits.push(...lines);
    const result = await checkItemPasteInWorker(build, lines);
    expect(result.parsedGlobalCount).toBe(build.game === 'poe1' ? 2 : 1);
    expect(result.output.offence.totalDps).toBe(calculateBuild(build).offence.totalDps);
    const pain = parseModLine(lines[1]!, 'Check', { game: build.game });
    expect(pain.map(mod => mod.name)).toEqual(build.game === 'poe1'
      ? ['PainAttunement'] : ['CritDamageBonusLowLifeMore', 'CritDamageBonusFullLifeMore']);
  });
});

describe('Storm limit and enemy presence', () => {
  it.each(['风暴技能的上限 +1', '+1 風暴技能上限', '+1 to Limit of Storm Skills', '+1 to Storm Limit'])(
    'preserves PoE 2 limits for %s', line => {
      expect(parseModLine(line, 'Tree', { game: 'poe2' })).toMatchObject([{ name: 'ActiveStormLimit', type: 'BASE', value: 1 }]);
      expect(parseModLine(line, 'Tree', { game: 'poe1' }).some(mod => mod.name === 'ActiveStormLimit')).toBe(false);
    });

  it.each(['Enemies in your Storms have -12% to all Elemental Resistances',
    '你风暴中的敌人所有元素抗性 -12%', '位於你風暴中的敵人會-12%全元素抗性'])('gates %s on the enemy', line => {
    const mods = parseModLine(line, 'Tree', { game: 'poe2' });
    expect(mods.map(mod => mod.name)).toEqual(['FireResist', 'ColdResist', 'LightningResist']);
    const db = new ModDB();
    db.addMods(mods);
    for (const mod of mods) {
      expect(mod).toMatchObject({ type: 'BASE', value: -12, target: 'enemy' });
      db.setCondition('EnemyInYourStorm', false);
      expect(db.sum('BASE', mod.name)).toBe(0);
      db.setCondition('EnemyInYourStorm', true);
      expect(db.sum('BASE', mod.name)).toBe(-12);
    }
  });
});

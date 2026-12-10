import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type Item, type PassiveNode } from '@webpob/core';
import { createEmptyBuild, hydrateCompactTree, registerTreeData, registerGemsData, registerBaseItems,
  registerStatMatcher, type CompactTreePayload, type CompactGemsPayload, type CompactBaseItemsPayload, type CompactStatMatcherPayload } from '@webpob/data';
import { localizeStatLine } from '@webpob/i18n';
import { ModDB } from './modDb.js';
import { parseModLine, parseModLines, parseModLineWithProvenance } from './modParser.js';
import { POE1_EXTRA_MOD_RULES } from './poe1/modParserPoe1.js';
import { POE2_EXTRA_MOD_RULES } from './poe2/modParserPoe2.js';
import { applyPreStatAscendancyMechanics, applyPostLifeAscendancyMechanics } from './ascendancyMods.js';
import { runCalcSetup } from './calcSetup.js';
import { computeIncomingEvadeChance, runCalcDefence } from './calcDefence.js';
import { collectBuildModCoverage } from './calcCoverage.js';
import { calculateBuild } from './engine.js';

const dataDir = path.resolve(__dirname, '../../../apps/web/public/data');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));
const item = (id: string, name: string, slot: Item['slotType'], explicits: string[]): Item => ({ id, name, slotType: slot,
  baseName: 'Synthetic Base', rarity: 'RARE', quality: 0, implicits: [], explicits });
function bare(): Build {
  const build = createEmptyBuild('poe1'); build.level = 90; build.classId = 'Marauder'; build.ascendancyId = 'None';
  build.tree = { ...build.tree, allocatedNodeIds: [], weaponSet1NodeIds: [], weaponSet2NodeIds: [], socketedJewels: {}, masteryEffects: {} };
  build.items = {}; build.equipped = {}; build.skills = []; build.config.customMods = '';
  return build;
}
const undeniableLines = ['+500 to Accuracy Rating', '1% increased Attack Speed per 150 Accuracy Rating', 'Gain Accuracy Rating equal to twice your Strength'];
const node = (stats: string[]): PassiveNode => ({ id: 44297, name: { en: 'Undeniable', zh: '不可置疑' }, kind: 'notable', x: 0, y: 0, adjacent: [], stats, ascendancyId: 'Juggernaut' });

beforeAll(() => {
  for (const game of ['poe1', 'poe2'] as const) {
    registerTreeData(hydrateCompactTree(read(`${game}-tree-${game === 'poe1' ? '3_30' : '0_5'}.json`) as CompactTreePayload));
    registerGemsData(game, read(`${game}-gems.json`) as CompactGemsPayload);
    registerBaseItems(read(`${game}-bases.json`) as CompactBaseItemsPayload);
  }
});

describe('Parser provenance and semantic modifier ownership', () => {
  it('reports handwritten common, game tables and compositional matches without changing the legacy API', () => {
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const raw = localizeStatLine('Gain Accuracy Rating equal to twice your Strength', locale);
      const result = parseModLineWithProvenance(raw, 'Synthetic', { game: 'poe1' });
      expect(result.status).toBe('matched'); expect(result.layer).toBe('handwritten-common');
      expect(result.ruleIndex).toBeTypeOf('number');
      expect(result.mods).toEqual(parseModLine(raw, 'Synthetic', { game: 'poe1' }));
    }
    const poe1 = parseModLineWithProvenance('100% increased Global Accuracy Rating', 'Synthetic', { game: 'poe1' });
    expect(poe1.status).toBe('matched');
    // Probe literal table rules directly by their actual identity, not by the requested game.
    for (const [rules, layer, line, game] of [
      [POE1_EXTRA_MOD_RULES, 'handwritten-poe1', '10% increased Damage while wielding two different Weapon Types', 'poe1'],
      [POE2_EXTRA_MOD_RULES, 'handwritten-poe2', 'Ignore Attribute Requirements to equip Gloves', 'poe2'],
    ] as const) {
      const legacy = parseModLineWithProvenance(line, 'Synthetic');
      expect(legacy.status, line).toBe('matched'); expect(legacy.layer, line).toBe(layer);
      expect(rules[legacy.ruleIndex!]?.pattern.test(legacy.normalizedLine)).toBe(true);
      const scoped = parseModLineWithProvenance(line, 'Synthetic', { game });
      expect(scoped.status, line).toBe('matched'); expect(scoped.layer, line).toBe(layer);
      expect(rules[scoped.ruleIndex!]?.pattern.test(scoped.normalizedLine)).toBe(true);
    }
    const compositional = parseModLineWithProvenance('4% increased Spell Damage per Power Charge while on Low Life', 'Synthetic');
    expect(compositional.status).toBe('matched'); expect(compositional.layer).toBe('compositional');
  });

  it('strictly isolates PoE 1 and PoE 2 parser tables when opts.game is provided', () => {
    // PoE 2-only rules MUST NOT trigger when parsing under game='poe1'
    const poe2OnlyLines = [
      'Ignore Attribute Requirements to equip Gloves',
      "100% Surpassing chance per enemy Power to gain Mountain's Teachings on Immobilising an enemy, up to a maximum of 5",
    ];
    for (const line of poe2OnlyLines) {
      const inPoe2 = parseModLineWithProvenance(line, 'Synthetic', { game: 'poe2' });
      expect(inPoe2.status, line).toBe('matched');
      expect(inPoe2.layer, line).toBe('handwritten-poe2');
      const inPoe1 = parseModLineWithProvenance(line, 'Synthetic', { game: 'poe1' });
      expect(inPoe1.layer, line).not.toBe('handwritten-poe2');
      expect(inPoe1.status, line).toBe('unsupported');
    }

    // PoE 1-only rules MUST NOT trigger when parsing under game='poe2'
    const poe1OnlyLine = 'You have Diamond Shrine Buff while affected by no Flasks';
    const inPoe1 = parseModLineWithProvenance(poe1OnlyLine, 'Synthetic', { game: 'poe1' });
    expect(inPoe1.status).toBe('matched');
    expect(inPoe1.layer).toBe('handwritten-poe1');
    const inPoe2 = parseModLineWithProvenance(poe1OnlyLine, 'Synthetic', { game: 'poe2' });
    expect(inPoe2.layer).not.toBe('handwritten-poe1');
    expect(inPoe2.status).toBe('unsupported');

    // Divergent game semantics (Bow damage flags & Herald Reservation Efficiency) route cleanly without cross-game conditionals in poe1/
    const bowPoe1 = parseModLine('10% increased Damage with Bows', 'Synthetic', { game: 'poe1' });
    const bowPoe2 = parseModLine('10% increased Damage with Bows', 'Synthetic', { game: 'poe2' });
    expect(bowPoe1[0]!.flags & ModFlag.Ailment).toBe(0);
    expect(bowPoe2[0]!.flags & ModFlag.Ailment).toBe(ModFlag.Ailment);

    const heraldPoe1 = parseModLine('8% increased Reservation Efficiency of Herald Skills', 'Synthetic', { game: 'poe1' });
    const heraldPoe2 = parseModLine('8% increased Reservation Efficiency of Herald Skills', 'Synthetic', { game: 'poe2' });
    expect(heraldPoe1[0]!.name).toBe('ManaReservationEfficiency');
    expect(heraldPoe2[0]!.name).toBe('HeraldReservationEfficiency');
  });

  it('preserves shared keystones and unique mechanics in both isolated PoE 1 and PoE 2 parser tables', () => {
    // PoE 2 Bramblejack ("Cannot Evade Enemy Attacks") -> CannotEvade=true & incoming evade chance forced to 0%
    const brambleDb = new ModDB();
    const brambleRes = parseModLineWithProvenance('Cannot Evade Enemy Attacks', 'Item: Bramblejack', { game: 'poe2' });
    expect(brambleRes.status).toBe('matched');
    expect(brambleRes.layer).toBe('handwritten-poe2');
    brambleDb.addMods(brambleRes.mods);
    expect(brambleDb.flag('CannotEvade')).toBe(true);
    expect(computeIncomingEvadeChance('poe2', 5000, 500)).toBeGreaterThan(0);
    expect(computeIncomingEvadeChance('poe2', 5000, 500, { cannotEvade: brambleDb.flag('CannotEvade') })).toBe(0);

    // PoE 2 historical Unleash modifier
    const unleashRes = parseModLineWithProvenance(
      'Skills Supported by Unleash have 10% increased Seal gain frequency',
      'Tree: Unleash',
      { game: 'poe2' },
    );
    expect(unleashRes.status).toBe('matched');
    expect(unleashRes.layer).toBe('handwritten-poe2');
    expect(unleashRes.mods).toEqual([
      expect.objectContaining({ name: 'UnleashSealGainFrequency', type: 'INC', value: 10 }),
    ]);

    // PoE 1 Vaal Pact, Lethe Shade, and Midnight Bargain ("Reserves 30% of Life")
    const vaalPactRes = parseModLineWithProvenance(
      'Cannot Recover Life other than from Leech',
      'Tree: Vaal Pact',
      { game: 'poe1' },
    );
    expect(vaalPactRes.status).toBe('matched');
    expect(vaalPactRes.layer).toBe('handwritten-poe1');
    expect(vaalPactRes.mods.map((m) => m.name)).toEqual(
      expect.arrayContaining(['VaalPact', 'CannotRecoverLifeOtherThanLeech']),
    );

    const letheShadeRes = parseModLineWithProvenance(
      "Take 50% less Damage over Time if you've started taking Damage over Time in the past second",
      'Tree: Lethe Shade',
      { game: 'poe1' },
    );
    expect(letheShadeRes.status).toBe('matched');
    expect(letheShadeRes.layer).toBe('handwritten-poe1');
    expect(letheShadeRes.mods).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Heartstopper', type: 'FLAG', value: true }),
        expect.objectContaining({ name: 'DotDamageTaken', type: 'MORE', value: -50 }),
      ]),
    );

    const midnightBargainRes = parseModLineWithProvenance(
      'Reserves 30% of Life',
      'Item: Midnight Bargain',
      { game: 'poe1' },
    );
    expect(midnightBargainRes.status).toBe('matched');
    expect(midnightBargainRes.layer).toBe('handwritten-poe1');
    expect(midnightBargainRes.mods).toEqual([
      expect.objectContaining({ name: 'LifeReservedPct', type: 'BASE', value: 30 }),
    ]);

    // PoE 2 Eternal Youth across EN, normalized EN alias, zh-CN, and zh-TW
    for (const line of [
      'Life Recharges instead of Energy Shield',
      'Energy Shield Recharge instead applies to Life',
      '能量护盾充能改为生命充能',
      '能量護盾充能改為生命充能',
    ]) {
      const res = parseModLineWithProvenance(line, 'Tree: Eternal Youth', { game: 'poe2' });
      expect(res.status, line).toBe('matched');
      expect(res.layer, line).toBe('handwritten-poe2');
      expect(res.mods, line).toEqual([
        expect.objectContaining({ name: 'EnergyShieldRechargeAppliesToLife', type: 'FLAG', value: true }),
        expect.objectContaining({ name: 'NoEnergyShieldRecharge', type: 'FLAG', value: true }),
        expect.objectContaining({ name: 'EternalYouth', type: 'FLAG', value: true }),
      ]);
    }
  });

  it('distinguishes ignored metadata/flavour from unsupported stat text in all locales', () => {
    for (const line of ['', 'Rarity: Rare', '稀有度: 稀有', '品質: +20%', '"A forgotten promise."', 'Flavour: A forgotten promise.']) {
      expect(parseModLineWithProvenance(line, 'Synthetic').status, line).toBe('ignored');
    }
    for (const line of ['17% increased Quantum Damage', '量子伤害提高 17%', '增加 17% 量子傷害', 'Cannot perform quantum leaps']) {
      expect(parseModLineWithProvenance(line, 'Synthetic').status, line).toBe('unsupported');
    }
  });

  it('exposes stat-matcher provenance and canonical consumer aliases', () => {
    const payload: CompactStatMatcherPayload = { game: 'poe2', schemaVersion: 1, source: 'Synthetic', generatedAt: '2026-01-01', canonicalCount: 3, ruleCount: 3, rules: [
      { p: 'Review grants {0} spell block', s: 'g', l: 'en', o: [{ n: 'BlockSpell', t: 'BASE', a: 0 }] },
      { p: '测试获得 {0} 混沌抗性', s: 'g', l: 'zh', o: [{ n: 'ChaosResistance', t: 'BASE', a: 0 }] },
      { p: 'Review grants {0} maximum charges', s: 'g', l: 'en', o: [{ n: 'EnduranceChargesMax', t: 'BASE', a: 0 }] },
    ] };
    registerStatMatcher(payload);
    try {
      for (const [line, name] of [['Review grants 5 spell block', 'SpellBlockChance'], ['测试获得 5 混沌抗性', 'ChaosResist'], ['Review grants 2 maximum charges', 'MaxEnduranceCharges']]) {
        const result = parseModLineWithProvenance(line!, 'Synthetic', { game: 'poe2' });
        expect(result.status).toBe('matched'); expect(result.layer).toBe('stat-matcher'); expect(result.mods[0]?.name).toBe(name);
      }
    } finally { registerStatMatcher(read('poe2-stat-matcher.json') as CompactStatMatcherPayload); }
  });

  it('owns real Undeniable grants exactly once, without negative source cancellation', () => {
    const build = bare(); build.ascendancyId = 'Juggernaut'; build.tree.allocatedNodeIds = [44297];
    const setup = runCalcSetup(build), output = runCalcDefence(build, setup).defence;
    const without = bare(), baseSetup = runCalcSetup(without), base = runCalcDefence(without, baseSetup).defence;
    const accuracy = setup.db.calcStat('Accuracy');
    expect(accuracy.total).toBe(baseSetup.db.calcStat('Accuracy').total + 500 + 2 * output.str);
    expect(setup.db.sum('INC', 'Speed', ModFlag.Attack)).toBe(Math.floor(accuracy.total / 150));
    expect(accuracy.sources.some(s => /dedup/i.test(s.source) || (typeof s.value === 'number' && s.value < 0))).toBe(false);
    expect(output.str).toBe(base.str);
  });

  it('retains empty-stat legacy fallback, but parsed nodes work independently of their display name', () => {
    for (const stats of [[], undeniableLines]) {
      const db = new ModDB(); db.addMods(parseModLines(stats, 'Passive grant'));
      applyPreStatAscendancyMechanics({ game: 'poe1', db, allocatedNodes: [node(stats)] });
      applyPostLifeAscendancyMechanics({ game: 'poe1', db, allocatedNodes: [node(stats)], str: 500, dex: 0, int: 0, maxLife: 1000, maxMana: 500 });
      expect(db.calcStat('Accuracy').total).toBe(1500);
      expect(db.sum('INC', 'Speed', ModFlag.Attack)).toBe(10);
    }
    for (const line of ['获得等同于力量 2 倍的命中值', '獲得等同於力量 2 倍的命中值']) {
      expect(parseModLine(line, 'Passive grant')[0]).toMatchObject({ name: 'Accuracy', value: 2, tags: [{ type: 'PerStat', stat: 'Str', div: 1 }] });
    }
  });

  it('applies the Strength damage override from a rare Doom Plate and custom modifiers', () => {
    const text = "Strength's Damage Bonus instead grants 3% increased Melee Physical Damage per 10 Strength";
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const build = bare(); build.items.body = item('body', 'Doom Plate', 'Body Armour', [localizeStatLine(text, locale)]); build.equipped['Body Armour'] = 'body';
      const setup = runCalcSetup(build), output = runCalcDefence(build, setup).defence;
      expect(setup.db.override('MeleePhysPctPer10StrOverride')).toBe(3);
      expect(setup.db.sum('INC', 'PhysicalDamage', ModFlag.Melee)).toBe(Math.floor(output.str * 0.3));
    }
    const custom = bare(); custom.config.customMods = text;
    const setup = runCalcSetup(custom); runCalcDefence(custom, setup);
    expect(setup.db.sum('INC', 'PhysicalDamage', ModFlag.Melee)).toBe(Math.floor(setup.db.getEvalContext().stats.Str! * 0.3));
  });

  it('reflects a ring through semantic text on Mirror Band, including CN/TW wording', () => {
    for (const line of ['Reflects your other Ring', 'Reflects your opposite Ring', 'Reflects opposite Ring', '镜像反映你的另一枚戒指', '映照你的另一枚戒指', '鏡像反映你的另一枚戒指']) {
      expect(parseModLineWithProvenance(line, 'Synthetic').status).toBe('matched');
      const build = bare(); build.items.left = item('left', 'Ruby Band', 'Ring 1', ['+40% to Fire Resistance']);
      build.items.mirror = item('mirror', 'Mirror Band', 'Ring 2', [line]); build.equipped['Ring 1'] = 'left'; build.equipped['Ring 2'] = 'mirror';
      const mirrored = calculateBuild(build).defence.fireResist;
      delete build.equipped['Ring 2'];
      expect(mirrored - calculateBuild(build).defence.fireResist).toBe(40);
    }
  });

  it('reports layer counts without changing the existing coverage fields', () => {
    const build = bare(); build.config.customMods = 'Gain Accuracy Rating equal to twice your Strength\n17% increased Quantum Damage';
    const result = collectBuildModCoverage(build, runCalcSetup(build));
    expect(result.totalLines).toBe(2); expect(result.parsedLines).toBe(1); expect(result.unparsedMods).toHaveLength(1);
    expect(result.layerCounts?.['handwritten-common']).toBe(1);
  });
});

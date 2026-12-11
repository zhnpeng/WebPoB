import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createEmptyBuild,
  createSamplePoe2Build,
  hydrateCompactTree,
  registerClassesData,
  registerGemsData,
  registerTreeData,
  type CompactGemsPayload,
  type CompactTreePayload,
} from '@webpob/data';
import { KeywordFlag, ModFlag, type Build, type CharacterClassDef, type Item } from '@webpob/core';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';
import { ModDB } from '../modDb.js';
import { parseModLine, parseModLines, parseModLineWithProvenance } from '../modParser.js';

function loadPublicJson<T>(name: string): T {
  return JSON.parse(
    readFileSync(new URL(`../../../../apps/web/public/data/${name}.json`, import.meta.url), 'utf8'),
  ) as T;
}

const rawV1Tree = loadPublicJson<CompactTreePayload>('poe2-tree-1_0');
const v1Tree = hydrateCompactTree(rawV1Tree);
registerTreeData(v1Tree);
registerClassesData('poe2', loadPublicJson<{ classes: CharacterClassDef[] }>('poe2-classes').classes);
registerGemsData('poe2', loadPublicJson<CompactGemsPayload>('poe2-gems'));

function nodeStats(id: number): string[] {
  const node = v1Tree.nodes[id];
  expect(node, `PoE 2 1.0 node ${id} should exist`).toBeDefined();
  return node!.stats;
}

function makePoe2Build(opts?: {
  ids?: number[];
  classId?: string;
  ascendancyId?: string;
  level?: number;
  customMods?: string;
  config?: Partial<Build['config']>;
  gemId?: string;
  items?: Record<string, Item>;
  equipped?: Build['equipped'];
}): Build {
  const sample = createSamplePoe2Build();
  const base = createEmptyBuild('poe2');
  return {
    ...base,
    classId: opts?.classId ?? 'Shadow',
    ascendancyId: opts?.ascendancyId ?? '',
    level: opts?.level ?? 90,
    items: opts?.items ?? {},
    equipped: opts?.equipped ?? {},
    skills: [
      {
        id: 'main',
        label: '',
        enabled: true,
        gems: [
          {
            instanceId: 'main_gem',
            gemId: opts?.gemId ?? 'poe2_spark',
            level: 20,
            quality: 0,
            enabled: true,
          },
        ],
      },
    ],
    mainSkillGroupId: 'main',
    tree: {
      ...sample.tree,
      treeVersion: '1_0',
      allocatedNodeIds: opts?.ids ?? [],
      weaponSet1NodeIds: [],
      weaponSet2NodeIds: [],
      masteryEffects: {},
      socketedJewels: {},
    },
    config: {
      ...base.config,
      ...opts?.config,
      customMods: opts?.customMods ?? opts?.config?.customMods ?? '',
    },
  };
}

function bodyArmourItem(armour: number, evasion: number, energyShield: number): Item {
  return {
    id: 'body_1',
    name: 'Synthetic Body Armour',
    baseName: 'Body Armour',
    rarity: 'NORMAL',
    slotType: 'Body Armour',
    quality: 0,
    implicits: [],
    explicits: [],
    armourStats: { armour, evasion, energyShield },
  };
}

describe('PoE 2 1.0 R2 ModParser, Conditions & Ascendancy Fixes', () => {
  describe('F01 — Cadigan Forge canonical Ward', () => {
    it('emits canonical Ward with separate integer rounding and scales into defence.ward', () => {
      const stats = nodeStats(15622);
      const mods = parseModLines(stats, "Tree: Target: Cadigan's Forge", { game: 'poe2' });
      const wardMods = mods.filter((m) => m.name === 'Ward' && m.type === 'BASE');
      expect(wardMods).toHaveLength(2);
      expect(mods.some((m) => m.name === 'RunicWard')).toBe(false);

      // Separate integer rounding check: floor((103 + 104) / 5) * 1 + floor(109 / 5) * 2 = 41 + 42 = 83
      const db = new ModDB();
      db.addMods(mods);
      db.setStat('BodyArmourArmour', 103);
      db.setStat('BodyArmourEvasion', 104);
      db.setStat('BodyArmourES', 109);
      expect(db.sum('BASE', 'Ward')).toBe(83);

      // End-to-end build with 100/100/100 body armour: floor(200/5)*1 + floor(100/5)*2 = 80 Ward
      const baseBuild = makePoe2Build({
        ascendancyId: 'Infiltrator',
        items: { body_1: bodyArmourItem(100, 100, 100) },
        equipped: { 'Body Armour': 'body_1' },
      });
      const baseOut = calculateBuild(baseBuild);
      expect(baseOut.defence.ward ?? 0).toBe(0);

      const cadiganBuild = makePoe2Build({
        ids: [15622],
        ascendancyId: 'Infiltrator',
        items: { body_1: bodyArmourItem(100, 100, 100) },
        equipped: { 'Body Armour': 'body_1' },
      });
      const cadiganOut = calculateBuild(cadiganBuild);
      expect(cadiganOut.defence.ward).toBe(80);
      expect(cadiganOut.defence.effectiveHitPool).toBeGreaterThan(baseOut.defence.effectiveHitPool);

      // Nearby 5% increased maximum Runic Ward node (13317) scales Cadigan's Ward: 80 * 1.05 = 84
      const scaledBuild = makePoe2Build({
        ids: [15622, 13317],
        ascendancyId: 'Infiltrator',
        items: { body_1: bodyArmourItem(100, 100, 100) },
        equipped: { 'Body Armour': 'body_1' },
      });
      expect(calculateBuild(scaledBuild).defence.ward).toBe(84);
    });
  });

  describe('F02 / C-06 — Nightguard vs Darkness separation', () => {
    it('parses Embrace the Night (14793) into Nightguard + PlayerHasNightguard + NightguardAbsorbsDamage (never Darkness)', () => {
      const mods = parseModLines(nodeStats(14793), 'Tree: Embrace the Night', { game: 'poe2' });
      expect(mods).toContainEqual(expect.objectContaining({ name: 'PlayerHasNightguard', type: 'FLAG', value: true }));
      expect(mods).toContainEqual(expect.objectContaining({ name: 'NightguardAbsorbsDamage', type: 'FLAG', value: true }));
      expect(mods).toContainEqual(expect.objectContaining({ name: 'Nightguard', type: 'BASE', value: 100 }));
      expect(mods).toContainEqual(
        expect.objectContaining({
          name: 'Nightguard',
          type: 'BASE',
          value: 10,
          tags: [{ type: 'Multiplier', var: 'Level' }],
        }),
      );
      expect(mods.some((m) => m.name === 'Darkness' || m.name === 'PlayerHasDarkness' || m.name === 'DarknessAbsorbsDamage')).toBe(false);

      const build = makePoe2Build({ ids: [14793], level: 90 });
      const out = calculateBuild(build);
      expect(out.defence.spirit).toBe(0);
      expect(out.defence.darkness).toBe(1000);
    });

    it('keeps Maximum Darkness (8478, 20445) strictly on Darkness BASE without Nightguard absorption or pool inflation', () => {
      for (const id of [8478, 20445, 47569, 50587]) {
        const mods = parseModLines(nodeStats(id), `Tree: ${v1Tree.nodes[id]!.name.en}`, { game: 'poe2' });
        expect(mods.some((m) => m.name === 'Darkness' && m.type === 'BASE')).toBe(true);
        expect(
          mods.some((m) =>
            ['PlayerHasNightguard', 'NightguardAbsorbsDamage', 'Nightguard', 'PlayerHasDarkness', 'DarknessAbsorbsDamage'].includes(m.name),
          ),
        ).toBe(false);
      }
      expect(parseModLine('Base Maximum Darkness is 100', 'Test', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Darkness', type: 'BASE', value: 100 }),
      ]);

      const control = makePoe2Build({
        items: { body_1: bodyArmourItem(100, 100, 100) },
        equipped: { 'Body Armour': 'body_1' },
      });
      const withMalice = makePoe2Build({
        ids: [8478],
        items: { body_1: bodyArmourItem(100, 100, 100) },
        equipped: { 'Body Armour': 'body_1' },
      });
      const controlDef = calculateBuild(control).defence;
      const maliceDef = calculateBuild(withMalice).defence;
      expect(maliceDef.darkness).toBeUndefined();
      expect(maliceDef.maxPhysHitTaken).toBe(controlDef.maxPhysHitTaken);
      expect(maliceDef.maxChaosHitTaken).toBe(controlDef.maxChaosHitTaken);

      // Adding +3 to Maximum Darkness does not inflate Embrace the Night's 1000 Nightguard pool
      const nightOnly = calculateBuild(makePoe2Build({ ids: [14793], level: 90 })).defence;
      const nightPlusDarkness = calculateBuild(makePoe2Build({ ids: [14793, 20445], level: 90 })).defence;
      expect(nightOnly.darkness).toBe(1000);
      expect(nightPlusDarkness.darkness).toBe(1000);
    });

    it('only emits DarknessAbsorbsDamage for explicit legacy Reserve Darkness wording', () => {
      const legacy = parseModLine(
        'If you would lose Life or Energy Shield from taking Damage, Reserve that much Darkness instead if able',
        'Legacy',
        { game: 'poe2' },
      );
      expect(legacy).toContainEqual(expect.objectContaining({ name: 'PlayerHasDarkness', type: 'FLAG', value: true }));
      expect(legacy).toContainEqual(expect.objectContaining({ name: 'DarknessAbsorbsDamage', type: 'FLAG', value: true }));
    });
  });

  describe('F03 & F07 — 1.0 Pain Attunement & incoming Critical Damage Bonus', () => {
    it('parses exact 1.0 Pain Attunement (55048) Low-Life hit trigger and 50% more incoming crit damage', () => {
      const mods = parseModLines(nodeStats(55048), 'Tree: Pain Attunement', { game: 'poe2' });
      expect(mods).toContainEqual(
        expect.objectContaining({
          name: 'Damage',
          type: 'MORE',
          value: 20,
          tags: [
            { type: 'Condition', var: 'LowLife' },
            { type: 'Condition', var: 'BeenHitRecently' },
          ],
        }),
      );
      expect(mods).toContainEqual(
        expect.objectContaining({
          name: 'CritExtraDamageTaken',
          type: 'MORE',
          value: 50,
        }),
      );

      // DPS check: requires BOTH LowLife AND BeenHitRecently
      const baseDps = calculateBuild(makePoe2Build()).offence.totalDps;
      const paInactiveDps = calculateBuild(makePoe2Build({ ids: [55048] })).offence.totalDps;
      const paLowLifeOnly = calculateBuild(
        makePoe2Build({ ids: [55048], config: { conditionLowLife: true } }),
      ).offence.totalDps;
      const paHitOnly = calculateBuild(
        makePoe2Build({ ids: [55048], config: { rawInputs: { conditionBeenHitRecently: true } } }),
      ).offence.totalDps;
      const paBoth = calculateBuild(
        makePoe2Build({
          ids: [55048],
          config: { conditionLowLife: true, rawInputs: { conditionBeenHitRecently: true } },
        }),
      ).offence.totalDps;

      expect(paInactiveDps).toBeCloseTo(baseDps, 4);
      expect(paLowLifeOnly).toBeCloseTo(baseDps, 4);
      expect(paHitOnly).toBeCloseTo(baseDps, 4);
      expect(paBoth / baseDps).toBeCloseTo(1.2, 2);

      // Incoming crit penalty lowers EHP when enemies crit
      const critCfg: Partial<Build['config']> = {
        rawInputs: { enemyCritChance: 100, enemyCritDamage: 100 },
      };
      const critBaseEhp = calculateBuild(makePoe2Build({ config: critCfg })).defence.effectiveHitPool;
      const critPaEhp = calculateBuild(makePoe2Build({ ids: [55048], config: critCfg })).defence.effectiveHitPool;
      expect(critPaEhp).toBeLessThan(critBaseEhp);
    });

    it('routes all 11 incoming critical damage nodes to canonical CritExtraDamageTaken and preserves totem condition', () => {
      const f07NodeIds = [8509, 25092, 25458, 25823, 28267, 34853, 37568, 45370, 55048, 56910, 59061];
      for (const id of f07NodeIds) {
        const mods = parseModLines(nodeStats(id), `Tree: ${v1Tree.nodes[id]!.name.en}`, { game: 'poe2' });
        expect(mods.some((m) => m.name === 'CritExtraDamageTaken'), `node ${id}`).toBe(true);
        expect(
          mods.some((m) => m.name === 'EnemyCritDamageBonusInc' || (m.name === 'CritDamageReduction' && m.type === 'INC')),
          `node ${id} should not emit dead crit reduction stats`,
        ).toBe(false);
      }

      const critCfg: Partial<Build['config']> = {
        rawInputs: { enemyCritChance: 100, enemyCritDamage: 100 },
      };
      const baseEhp = calculateBuild(makePoe2Build({ config: critCfg })).defence.effectiveHitPool;
      const reducedEhp = calculateBuild(makePoe2Build({ ids: [8509], config: critCfg })).defence.effectiveHitPool;
      expect(reducedEhp).toBeGreaterThan(baseEhp);

      // Node 25823: "Hits against you have 50% reduced Critical Damage Bonus while you have a Totem"
      const totemMods = parseModLines(nodeStats(25823), "Tree: Rongokurai's Grace", { game: 'poe2' });
      expect(totemMods).toContainEqual(
        expect.objectContaining({
          name: 'CritExtraDamageTaken',
          type: 'INC',
          value: -50,
          tags: [{ type: 'Condition', var: 'HaveTotem' }],
        }),
      );
      const noTotemEhp = calculateBuild(makePoe2Build({ ids: [25823], config: critCfg })).defence.effectiveHitPool;
      const withTotemEhp = calculateBuild(
        makePoe2Build({
          ids: [25823],
          config: { rawInputs: { enemyCritChance: 100, enemyCritDamage: 100, multiplierSummonedTotem: 1 } },
        }),
      ).defence.effectiveHitPool;
      expect(noTotemEhp).toBe(baseEhp);
      expect(withTotemEhp).toBeGreaterThan(baseEhp);
    });
  });

  describe('F04 — Bullet-prefixed keystone clauses', () => {
    it('collects exact shipped Hollow Palm Technique (64601) speed and crit scaling clauses', () => {
      const stats = nodeStats(64601);
      const parsed = parseModLines(stats, 'Tree: Hollow Palm Technique', { game: 'poe2' });
      expect(parsed).toContainEqual(expect.objectContaining({ name: 'HollowPalmTechnique', type: 'FLAG', value: true }));
      expect(parsed).toContainEqual(expect.objectContaining({ name: 'HollowPalmAttackSpeedPerEvasion', type: 'BASE' }));
      expect(parsed).toContainEqual(expect.objectContaining({ name: 'HollowPalmCritPerEs', type: 'BASE' }));

      const build = makePoe2Build({
        ids: [64601],
        classId: 'Monk',
        gemId: 'poe2_playerdefaultquarterstaff',
        items: { body_1: bodyArmourItem(0, 750, 100) },
        equipped: { 'Body Armour': 'body_1' },
      });
      const setup = runCalcSetup(build);
      expect(setup.db.sum('BASE', 'HollowPalmAttackSpeedPerEvasion', ModFlag.Attack)).toBeCloseTo(1 / 75, 6);
      expect(setup.db.sum('BASE', 'HollowPalmCritPerEs', ModFlag.Attack)).toBeCloseTo(0.01, 6);

      const unbulletedRef = makePoe2Build({
        classId: 'Monk',
        gemId: 'poe2_playerdefaultquarterstaff',
        items: { body_1: bodyArmourItem(0, 750, 100) },
        equipped: { 'Body Armour': 'body_1' },
        customMods: [
          'Can Attack as though using a Quarterstaff while both of your hand slots are empty',
          '1% more Attack Speed per 75 Item Evasion on Equipped Armour Items',
          '+0.1% to Critical Hit Chance per 10 Item Energy Shield on Equipped Armour Items',
        ].join('\n'),
      });
      const actualOut = calculateBuild(build);
      const refOut = calculateBuild(unbulletedRef);
      expect(actualOut.offence.speed).toBeCloseTo(refOut.offence.speed, 4);
      expect(actualOut.offence.critChance).toBeCloseTo(refOut.offence.critChance, 4);
      expect(actualOut.offence.totalDps).toBeCloseTo(refOut.offence.totalDps, 2);
    });

    it('collects exact shipped Wildsurge Incantation (49363) clauses from tree, parseModLines, and joined bullet lines', () => {
      const stats = nodeStats(49363);
      const parsed = parseModLines(stats, 'Tree: Wildsurge Incantation', { game: 'poe2' });
      expect(parsed).toContainEqual(
        expect.objectContaining({
          name: 'Damage',
          type: 'MORE',
          value: 50,
          keywordFlags: KeywordFlag.Spell,
          tags: [{ type: 'SkillType', skillType: 'Storm|Plant' }],
        }),
      );
      expect(parsed).toContainEqual(
        expect.objectContaining({
          name: 'Cost',
          type: 'MORE',
          value: -50,
          keywordFlags: KeywordFlag.Spell,
          tags: [{ type: 'SkillType', skillType: 'Storm|Plant' }],
        }),
      );
      expect(parsed).toContainEqual(
        expect.objectContaining({
          name: 'Duration',
          type: 'MORE',
          value: -75,
          keywordFlags: KeywordFlag.Spell,
          tags: [{ type: 'SkillType', skillType: 'Storm|Plant' }],
        }),
      );

      // Direct single-line parse after header join with bullet
      expect(parseModLine('Storm and Plant Spells: • deal 50% more damage', 'Test', { game: 'poe2' })).toContainEqual(
        expect.objectContaining({ name: 'Damage', type: 'MORE', value: 50 }),
      );

      const baseFirestorm = calculateBuild(makePoe2Build({ classId: 'Druid', gemId: 'poe2_firestorm' })).offence;
      const wildFirestorm = calculateBuild(makePoe2Build({ ids: [49363], classId: 'Druid', gemId: 'poe2_firestorm' })).offence;
      expect(wildFirestorm.totalDps / baseFirestorm.totalDps).toBeCloseTo(1.5, 2);
      expect(wildFirestorm.manaCost).toBeLessThan(baseFirestorm.manaCost);
    });

    it('does not strip unspaced Tawhoa Overgrowth bullets into unconditional global modifiers', () => {
      const mods = parseModLines(nodeStats(23557), "Tree: Tawhoa's Overgrowth", { game: 'poe2' });
      expect(mods.some((m) => m.name === 'FissureBranchCount')).toBe(false);
    });
  });

  describe('F05 — Dead Conditional* stat elimination', () => {
    it('emits zero dead Conditional* stats across the entire shipped poe2-tree-1_0.json (base + classOptions + variants)', () => {
      const deadRe = /^Conditional(?:CritChance|Damage|Speed|ManaRegen|LifeRegen|CritDamageBonusInc)$/;
      const offending: string[] = [];
      const split = (s: string) =>
        s
          .replace(/\r?\n(?=[a-z])/g, ' ')
          .split(/\r?\n/)
          .map((x) => x.trim())
          .filter(Boolean);
      const scan = (id: number, name: string, stats?: string[]) => {
        for (const packed of stats ?? []) {
          for (const line of split(packed)) {
            const mods = parseModLine(line, `Tree: ${name}`, { game: 'poe2' });
            for (const mod of mods) {
              if (deadRe.test(mod.name)) offending.push(`${id}: ${line} -> ${mod.name}`);
            }
          }
        }
      };
      for (const n of rawV1Tree.nodes) {
        scan(n.id, n.en, n.st);
        const classOpts = (n.co ?? {}) as Record<string, { en: string; st?: string[] }>;
        for (const opt of Object.values(classOpts)) scan(n.id, opt.en, opt.st);
        for (const eff of n.ve ?? []) scan(n.id, n.en, eff.st);
      }
      expect(offending).toEqual([]);
    });

    it('emits canonical tagged stats for Shadow options (34168, 36479), Parry speed (65265), Stationary regen (1459), and Pierce (27999)', () => {
      // Shadow 34168 Assassinate
      const assassinate = v1Tree.nodes[34168]!.classOptions!.Shadow!.stats;
      const dbAssassinate = new ModDB();
      dbAssassinate.addMods(parseModLines(assassinate, 'Tree: Assassinate', { game: 'poe2' }));
      expect(dbAssassinate.sum('INC', 'CritChance')).toBe(0);
      dbAssassinate.setCondition('EnemyLowLife', true);
      expect(dbAssassinate.sum('INC', 'CritChance')).toBe(10);

      // Shadow 36479 Weak Points
      const weakPoints = v1Tree.nodes[36479]!.classOptions!.Shadow!.stats;
      const dbWeak = new ModDB();
      dbWeak.addMods(parseModLines(weakPoints, 'Tree: Weak Points', { game: 'poe2' }));
      expect(dbWeak.sum('INC', 'Damage')).toBe(0);
      dbWeak.setCondition('ExtractedImpaleRecently', true);
      expect(dbWeak.sum('INC', 'Damage')).toBe(16);
      dbWeak.setCondition('InflictedAilmentRecently', true);
      expect(dbWeak.sum('INC', 'Damage')).toBe(32);

      // 65265 Swift Interruption
      const dbParry = new ModDB();
      dbParry.addMods(parseModLines(nodeStats(65265), 'Tree: Swift Interruption', { game: 'poe2' }));
      expect(dbParry.sum('INC', 'Speed', ModFlag.Attack)).toBe(0);
      dbParry.setCondition('ParriedRecently', true);
      expect(dbParry.sum('INC', 'Speed', ModFlag.Attack)).toBe(12);

      // 1459 Stationary Mana Regen
      const dbStat = new ModDB();
      dbStat.addMods(parseModLines(nodeStats(1459), 'Tree: Mana Regen Stationary', { game: 'poe2' }));
      expect(dbStat.sum('INC', 'ManaRegen')).toBe(0);
      dbStat.setCondition('Stationary', true);
      expect(dbStat.sum('INC', 'ManaRegen')).toBe(16);

      // 27999 Projectiles deal 5% increased Damage with Hits for each time they have Pierced
      const dbPierce = new ModDB();
      dbPierce.addMods(parseModLines(nodeStats(27999), 'Tree: Pierce Damage', { game: 'poe2' }));
      expect(dbPierce.sum('INC', 'Damage', ModFlag.Projectile, KeywordFlag.Hit)).toBe(0);
      dbPierce.setStat('PiercedCount', 3);
      expect(dbPierce.sum('INC', 'Damage', ModFlag.Projectile, KeywordFlag.Hit)).toBe(15);

      // Genuinely unknown conditions must return unsupported rather than emitting dead fake stats
      expect(
        parseModLineWithProvenance('20% increased Damage while performing an Unknown Ritual', 'Test', { game: 'poe2' }).status,
      ).toBe('unsupported');
      expect(
        parseModLineWithProvenance('15% increased Mana Regeneration Rate while juggling Unknown Orbs', 'Test', { game: 'poe2' }).status,
      ).toBe('unsupported');
    });
  });

  describe('C-04 & F11 — Threshold parser canonical mapping & condition preservation', () => {
    it('maps Elemental Ailment Threshold (3681, 9112) to canonical AilmentThreshold and raises defence.ailmentThreshold', () => {
      const mods = parseModLines(nodeStats(3681), 'Tree: Elemental Threshold', { game: 'poe2' });
      expect(mods).toEqual([expect.objectContaining({ name: 'AilmentThreshold', type: 'INC', value: 17 })]);

      const baseDef = calculateBuild(makePoe2Build()).defence;
      const withCustom3681 = calculateBuild(makePoe2Build({ customMods: nodeStats(3681).join('\n') })).defence;
      const withNode9112 = calculateBuild(makePoe2Build({ ids: [9112] })).defence;
      expect(withCustom3681.ailmentThreshold).toBeGreaterThan(baseDef.ailmentThreshold ?? 0);
      expect(withNode9112.ailmentThreshold).toBeGreaterThan(baseDef.ailmentThreshold ?? 0);
    });

    it('gates conditional Stun and Ailment thresholds strictly on their conditions', () => {
      const cases: Array<{ id: number; stat: string; expected: number; cond: string; neg?: boolean }> = [
        { id: 13379, stat: 'StunThreshold', expected: 20, cond: 'Parrying' },
        { id: 13379, stat: 'StunThreshold', expected: 20, cond: 'ParryActive' },
        { id: 63064, stat: 'StunThreshold', expected: 30, cond: 'FullLife' },
        { id: 17059, stat: 'StunThreshold', expected: 25, cond: 'Channelling' },
        { id: 41935, stat: 'StunThreshold', expected: 25, cond: 'Shapeshifted' },
        { id: 6898, stat: 'StunThreshold', expected: 15, cond: 'BeenStunnedRecently' },
        { id: 10677, stat: 'StunThreshold', expected: 25, cond: 'BeenStunnedRecently', neg: true },
        { id: 19546, stat: 'AilmentThreshold', expected: 40, cond: 'Surrounded' },
        { id: 19546, stat: 'StunThreshold', expected: 40, cond: 'Surrounded' },
      ];
      for (const tc of cases) {
        const db = new ModDB();
        db.addMods(parseModLines(nodeStats(tc.id), `Tree: ${tc.id}`, { game: 'poe2' }));
        db.setCondition(tc.cond, Boolean(tc.neg));
        expect(db.sum('INC', tc.stat), `inactive ${tc.id} (${tc.cond})`).toBe(0);
        db.setCondition(tc.cond, !tc.neg);
        expect(db.sum('INC', tc.stat), `active ${tc.id} (${tc.cond})`).toBe(tc.expected);
      }
      // Unrecognized suffix must never leak unconditionally
      expect(
        parseModLine('20% increased Stun Threshold while doing an Unknown Action', 'Test', { game: 'poe2' }),
      ).toEqual([]);
    });
  });

  describe('C-05 — Ready Stance primes Readied', () => {
    it('sets Readied=true when stance is Ready, preserves explicit conditionReadied, and respects typed-over-imported precedence', () => {
      const line = 'Skills used while Readied have 50% increased Critical Damage Bonus';
      const base = calculateBuild(makePoe2Build({ customMods: line })).offence;
      const fromStance = calculateBuild(makePoe2Build({ customMods: line, config: { stance: 'Ready' } })).offence;
      const fromRawCheckbox = calculateBuild(
        makePoe2Build({ customMods: line, config: { rawInputs: { conditionReadied: true } } }),
      ).offence;

      expect(base.critMultiplier).toBe(200);
      expect(fromStance.critMultiplier).toBe(250);
      expect(fromRawCheckbox.critMultiplier).toBe(250);
      expect(fromStance.totalDps).toBeCloseTo(fromRawCheckbox.totalDps, 4);

      // Ready stance does NOT falsely activate UsedSkillFromReadyStanceRecently
      const stanceCtx = runCalcSetup(makePoe2Build({ config: { stance: 'Ready' } })).db.getEvalContext();
      expect(stanceCtx.conditions.ReadyStance).toBe(true);
      expect(stanceCtx.conditions.Readied).toBe(true);
      expect(Boolean(stanceCtx.conditions.UsedSkillFromReadyStanceRecently)).toBe(false);

      // Typed stance='None' clears stale imported bloodSandStance='READY'
      const clearedCtx = runCalcSetup(
        makePoe2Build({ config: { stance: 'None', rawInputs: { bloodSandStance: 'READY' } } }),
      ).db.getEvalContext();
      expect(clearedCtx.conditions.ReadyStance).toBe(false);
      expect(clearedCtx.conditions.Readied).toBe(false);

      // Explicit conditionReadied=true still works when stance='None'
      const explicitCtx = runCalcSetup(
        makePoe2Build({ config: { stance: 'None', rawInputs: { conditionReadied: true } } }),
      ).db.getEvalContext();
      expect(explicitCtx.conditions.ReadyStance).toBe(false);
      expect(explicitCtx.conditions.Readied).toBe(true);

      // Typed stance='Ready' overrides stale imported conditionReadied=false
      const explicitFalseCtx = runCalcSetup(
        makePoe2Build({ config: { stance: 'Ready', rawInputs: { conditionReadied: false } } }),
      ).db.getEvalContext();
      expect(explicitFalseCtx.conditions.Readied).toBe(false);
    });
  });

  describe('C-07 — Cull the Hordes canonical CullPercent', () => {
    it('emits CullPercent INC 40 gated on EnemyRareOrUnique and matches unconditional culling DPS against bosses', () => {
      const mods = parseModLines(nodeStats(36341), 'Tree: Cull the Hordes', { game: 'poe2' });
      expect(mods).toEqual([
        expect.objectContaining({
          name: 'CullPercent',
          type: 'INC',
          value: 40,
          tags: [{ type: 'Condition', var: 'EnemyRareOrUnique' }],
        }),
      ]);

      const baselineBoss = calculateBuild(
        makePoe2Build({ customMods: 'Culling Strike', config: { enemyIsBoss: 'Guardian' } }),
      ).offence.totalDps;
      const unconditionalBoss = calculateBuild(
        makePoe2Build({
          customMods: 'Culling Strike\n40% increased Culling Strike Threshold',
          config: { enemyIsBoss: 'Guardian' },
        }),
      ).offence.totalDps;
      const cullHordesBoss = calculateBuild(
        makePoe2Build({
          ids: [36341],
          customMods: 'Culling Strike',
          config: { enemyIsBoss: 'Guardian' },
        }),
      ).offence.totalDps;
      const baselineNormal = calculateBuild(
        makePoe2Build({ customMods: 'Culling Strike', config: { enemyIsBoss: 'None' } }),
      ).offence.totalDps;
      const cullHordesNormal = calculateBuild(
        makePoe2Build({
          ids: [36341],
          customMods: 'Culling Strike',
          config: { enemyIsBoss: 'None' },
        }),
      ).offence.totalDps;

      expect(cullHordesBoss).toBeGreaterThan(baselineBoss);
      expect(cullHordesBoss).toBeCloseTo(unconditionalBoss, 4);
      expect(cullHordesNormal).toBeCloseTo(baselineNormal, 4);
    });
  });

  describe('F09 — Heartstopper mutually exclusive phases', () => {
    it('evaluates exact shipped Heartstopper (34497) to 0.5 or 1.5 depending on phase, never 0.75', () => {
      const db = new ModDB();
      db.addMods(parseModLines(nodeStats(34497), 'Tree: Heartstopper', { game: 'poe2' }));

      // Default / haven't started taking DoT in past second -> 50% more DoT taken (1.5x)
      expect(db.more('DotDamageTaken')).toBeCloseTo(1.5, 6);

      // Started taking DoT in past second -> 50% less DoT taken (0.5x)
      db.setCondition('StartedTakingDotInPastSecond', true);
      expect(db.more('DotDamageTaken')).toBeCloseTo(0.5, 6);

      db.setCondition('StartedTakingDotInPastSecond', false);
      expect(db.more('DotDamageTaken')).toBeCloseTo(1.5, 6);
    });
  });

  describe('F08 — Warband branch numeric lines & Scarred Faith (49547)', () => {
    it('parses the three 30% thrown weapon elemental gain lines (15234, 38214, 62321) into Attack DamageGainAs', () => {
      expect(parseModLines(nodeStats(15234), 'Tree: Molten Offering', { game: 'poe2' })).toContainEqual(
        expect.objectContaining({ name: 'FireDamageGainAsFire', type: 'BASE', value: 30, flags: ModFlag.Attack }),
      );
      expect(parseModLines(nodeStats(38214), "Tree: Mountain's Favour", { game: 'poe2' })).toContainEqual(
        expect.objectContaining({ name: 'ColdDamageGainAsCold', type: 'BASE', value: 30, flags: ModFlag.Attack }),
      );
      expect(parseModLines(nodeStats(62321), "Tree: Tsoatha's Blessing", { game: 'poe2' })).toContainEqual(
        expect.objectContaining({ name: 'LightningDamageGainAsLightning', type: 'BASE', value: 30, flags: ModFlag.Attack }),
      );

      // End-to-end elemental sword attack check: +30% extra Fire Attack damage from weapon's Fire damage
      const fireSword: Item = {
        id: 'sw_fire',
        name: 'Synthetic Fire Sword',
        baseName: 'One Hand Sword',
        rarity: 'RARE',
        slotType: 'Weapon 1',
        quality: 0,
        implicits: [],
        explicits: ['Adds 100 to 100 Fire Damage'],
        weaponStats: {
          physicalMin: 0,
          physicalMax: 0,
          attacksPerSecond: 1.5,
          critChance: 5,
          weaponType: 'Sword',
          twoHanded: false,
        },
      };
      const baseDps = calculateBuild(
        makePoe2Build({
          gemId: 'poe2_swordslash',
          items: { sw_fire: fireSword },
          equipped: { 'Weapon 1': 'sw_fire' },
        }),
      ).offence.totalDps;
      const forgeDps = calculateBuild(
        makePoe2Build({
          gemId: 'poe2_swordslash',
          items: { sw_fire: fireSword },
          equipped: { 'Weapon 1': 'sw_fire' },
          customMods: nodeStats(15234).join('\n'),
        }),
      ).offence.totalDps;
      expect(baseDps).toBeGreaterThan(0);
      expect(forgeDps / baseDps).toBeCloseTo(1.3, 2);
    });

    it('parses Warband utility numeric lines (2349, 9029, 54987, 40578) and Scarred Faith (49547)', () => {
      const deadlyCurrent = parseModLines(nodeStats(2349), 'Tree: Deadly Current', { game: 'poe2' });
      expect(deadlyCurrent).toContainEqual(
        expect.objectContaining({
          name: 'ChainCountMax',
          type: 'BASE',
          value: 1,
          tags: [{ type: 'SkillName', skillName: 'Brinerot Arc' }],
        }),
      );
      expect(deadlyCurrent).toContainEqual(expect.objectContaining({ name: 'ConduitLimit', type: 'BASE', value: 1 }));

      const stormLord = parseModLines(nodeStats(9029), 'Tree: The Storm Lord', { game: 'poe2' });
      expect(stormLord).toContainEqual(expect.objectContaining({ name: 'LightningCannotShock', type: 'FLAG', value: true }));
      expect(stormLord).toContainEqual(expect.objectContaining({ name: 'ElectrocutedEnemiesAreShocked', type: 'FLAG', value: true }));

      expect(parseModLines(nodeStats(54987), 'Tree: One with Winter', { game: 'poe2' })).toContainEqual(
        expect.objectContaining({ name: 'FreezeConsumeCount', type: 'BASE', value: 1 }),
      );
      const myriad = parseModLines(nodeStats(40578), 'Tree: Myriad Flurry', { game: 'poe2' });
      expect(myriad).toContainEqual(expect.objectContaining({ name: 'TempestCount', type: 'BASE', value: 3 }));
      expect(myriad).toContainEqual(expect.objectContaining({ name: 'TempestDurability', type: 'MORE', value: -40 }));

      // Scarred Faith (49547): "per monster Power"
      const scarred = parseModLines(nodeStats(49547), 'Tree: Scarred Faith', { game: 'poe2' });
      expect(scarred).toContainEqual(expect.objectContaining({ name: 'ScarredFaith', type: 'FLAG', value: true }));
      expect(scarred).toContainEqual(expect.objectContaining({ name: 'PhysPreventedRecoupAsEsPerPower', type: 'BASE', value: 5 }));
    });
  });
});

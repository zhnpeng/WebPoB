import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { KeywordFlag, ModFlag, type Build, type CalcDefenceOutput, type CalcOutput, type Locale, type GemDefinition, type Mod, type SkillGroup } from '@webpob/core';
import { createEmptyBuild, getGemById } from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { registerOracleData } from '../oracleTestFixtures.js';
import { ModDB } from '../modDb.js';
import { injectCompiledGemMods, splitModDBIntoActorBuses } from '../skillActorRuntime.js';
import { computeSkillResourceCosts } from '../offenceCostAndScaling.js';
import { runCalcSetup } from '../calcSetup.js';
import { calculateBuild } from '../engine.js';
import { resolveActiveSkill } from '../activeSkillResolver.js';
import { computeOffence, primePoe2ChaosDebuffs } from '../calcOffence.js';
import { resolvePoe2PersistentMinionTypes, resolvePoe2PersistentUndeadMinionTypes } from '../minionOffenceEngine.js';
import { enumerateGroupActiveSkills, resolvePoe2SupportGrantedEffects } from './poe2SupportGrantedSkills.js';
// Runtime imports keep React and frontend modules outside calc's TypeScript root.
const webRequire = createRequire(new URL('../../../../apps/web/package.json', import.meta.url));
const { createElement } = webRequire('react');
const { renderToStaticMarkup } = webRequire('react-dom/server');
const loadWebModule = (relativePath: string) => import(new URL(`../../../../apps/web/src/${relativePath}`, import.meta.url).href);
const { analyzeConfigRelevance } = await loadWebModule('utils/configRelevance.ts');
const { ConfigTab } = await loadWebModule('components/ConfigTab.tsx');
const { SidebarStats } = await loadWebModule('components/SidebarStats.tsx');
const store = vi.hoisted(() => ({ build: undefined as unknown as Build, calc: undefined as unknown as CalcOutput,
  locale: 'en' as Locale, calcReady: true, dataLoading: false, updateConfig: vi.fn() }));
vi.mock('../../../../apps/web/src/store/useWebPobStore', () => ({ useWebPobStore: () => store }));
vi.mock('../../../../apps/web/src/components/BuildInspector', () => ({ useBuildInspector: () => vi.fn() }));
vi.mock('@webpob/calc/diagnostics', () => ({ analyzeBuildDiagnostics: () => [] }));

// Numeric expectations are pinned to PoB2 #2778 (9ad086b4) sup_dex/int,
// SkillStatMap, CalcPerform, CalcOffence and ConfigOptions.
beforeAll(registerOracleData);
const lookup = (id: string) => getGemById('poe2', id);
const group = (id: string, ids: string[]): SkillGroup => ({ id, label: id, enabled: true, mainActiveSkillIndex: 1,
  gems: ids.map((gemId, i) => ({ gemId, instanceId: `${id}-${i}`, level: 20, quality: 0, enabled: true })) });
function build(groups: SkillGroup[] = [group('main', ['poe2_spark'])]): Build {
  const b = createEmptyBuild('poe2');
  b.level = 90; b.skills = groups; b.mainSkillGroupId = groups[0]?.id ?? '';
  b.config.customMods = ''; b.config.rawInputs = {};
  return b;
}
const mod = (name: string, value: number | boolean, type: Mod['type'] = 'BASE'): Mod =>
  ({ name, value, type, flags: 0, keywordFlags: 0, source: 'Synthetic' });
function supportDb(id: string) {
  const db = new ModDB(); const enemy = new ModDB(); const minion = new ModDB();
  injectCompiledGemMods(db, enemy, minion, lookup(id)!.compiledMods ?? [], `Support: ${lookup(id)!.name.en}`, { game: 'poe2' });
  return { db, enemy, minion };
}
function costs(db: ModDB, options: { spell?: boolean; continuous?: boolean; game?: 'poe1' | 'poe2' } = {}) {
  const b = build(); b.game = options.game ?? 'poe2';
  const spell = options.spell ?? true;
  const activeDef: GemDefinition = { id: 'synthetic-cost', game: b.game, category: 'active',
    name: { en: 'Synthetic', zh: '合成' }, color: 'blue', tags: [spell ? 'spell' : 'attack'], stats: [],
    skillTypes: [spell ? 'Spell' : 'Attack'], modFlags: spell ? ModFlag.Spell : ModFlag.Attack,
    keywordFlags: 0, manaCost: 20, skillData: { manaCostIsPerSecond: Number(options.continuous ?? false) } };
  return computeSkillResourceCosts({ activeLevelEntry: undefined, activeDef, activeLevel: 20, build: b,
    compatibleSupportNames: new Set(), poe1SupportCostMultiplier: 1, skillDb: db,
    flags: activeDef.modFlags, kwFlags: 0, isAttack: !spell, effectiveSkillTypeSet: new Set(activeDef.tags),
    _defence: { life: 1000 } as CalcDefenceOutput });
}

describe('PoE 2 1.0 #2778 Mysticism and resource costs', () => {
  it.each([['poe2_mysticismsupport', 15], ['poe2_mysticismsupporttwo', 20]] as const)(
    '%s grants the rounded buff only on full ES, only to spell damage and spell costs', (id, effect) => {
      for (const full of [true, false]) {
        const b = build([group('main', ['poe2_spark']), group('buff', ['poe2_arcticarmour', id])]);
        b.config.rawInputs = { conditionFullEnergyShield: full };
        const setup = runCalcSetup(b);
        expect(setup.db.flag('Mysticism')).toBe(full);
        expect(setup.db.more('Damage', ModFlag.Spell)).toBeCloseTo(full ? 1 + effect / 100 : 1);
        expect(setup.db.more('Damage', ModFlag.Attack)).toBe(1);
        const resource = costs(setup.db);
        expect(resource.manaCost).toBe(full ? 0 : 20);
        expect(resource.energyShieldCost).toBe(full ? 20 : 0);
        expect(costs(setup.db, { spell: false })).toMatchObject({ manaCost: 20, energyShieldCost: 0 });
        const offence = calculateBuild(b).offence;
        expect(offence.manaCost === 0).toBe(full);
        expect(offence.energyShieldCost ?? 0).toBe(full ? lookup('poe2_spark')!.manaCost : 0);
      }
    });

  it('uses BuffEffectOnSelf and MysticismEffect together before flooring', () => {
    const b = build([group('main', ['poe2_spark']), group('buff', ['poe2_arcticarmour', 'poe2_mysticismsupporttwo'])]);
    b.config.rawInputs = { conditionFullEnergyShield: true };
    b.config.customMods = '20% increased Effect of Buffs on you';
    expect(runCalcSetup(b).db.more('Damage', ModFlag.Spell)).toBeCloseTo(1.23);
  });

  it('converts upfront, percent, sustained and percent-per-second Mana costs', () => {
    const db = new ModDB(); db.addMod(mod('SpellCostESInsteadOfMana', true, 'FLAG'));
    db.addMod(mod('ManaPercentCost', 3)); db.addMod(mod('ManaPercentPerMinuteCost', 120));
    expect(costs(db)).toMatchObject({ manaCost: 0, energyShieldCost: 20, manaPercentCost: 0,
      energyShieldPercentCost: 3, manaPercentPerSecond: 0, energyShieldPercentPerSecond: 2 });
    expect(db.getEvalContext().stats.ESCost).toBe(20);
    db.addMod(mod('ManaPercentPerMinuteCost', -90));
    expect(costs(db).energyShieldPercentPerSecond).toBe(0.5);
    db.addMod(mod('ManaPercentPerMinuteCost', 90));
    expect(costs(db, { continuous: true })).toMatchObject({ manaCost: 0, manaPerSecond: 0,
      energyShieldPerSecond: 20, energyShieldPercentPerSecond: 2 });
  });

  it('converts base costs before applying resource-specific increases and efficiency', () => {
    const db = new ModDB(); db.addMod(mod('SpellCostESInsteadOfMana', true, 'FLAG'));
    db.addMod(mod('ManaCost', 100, 'INC'));
    expect(costs(db).energyShieldCost).toBe(20);
    db.addMod(mod('ESCost', 100, 'INC'));
    expect(costs(db).energyShieldCost).toBe(40);
    expect(costs(db, { continuous: true }).energyShieldPerSecond).toBe(40);
    db.addMod(mod('ESCostEfficiency', 100, 'INC'));
    expect(costs(db).energyShieldCost).toBe(20);
  });

  it('retains the existing ES-instead cost flag and no-cost override', () => {
    const db = new ModDB(); db.addMod(mod('CostESInsteadOfManaOrLife', true, 'FLAG'));
    expect(costs(db)).toMatchObject({ manaCost: 0, energyShieldCost: 20 });
    db.addMod(mod('HasNoCost', true, 'FLAG'));
    expect(costs(db)).toMatchObject({ manaCost: 0, lifeCost: 0 });
  });

  it('Derange grants flat 30% more DoT and adds 100% Mana cost as ES without spending less Mana', () => {
    const { db } = supportDb('poe2_derangesupport');
    db.setStat('Int', 500);
    expect(db.more('Damage', ModFlag.Dot)).toBe(1.3);
    expect(db.more('Damage', ModFlag.Hit)).toBe(1);
    expect(costs(db)).toMatchObject({ manaCost: 20, energyShieldCost: 20 });
    expect(costs(db, { continuous: true })).toMatchObject({ manaPerSecond: 20, energyShieldPerSecond: 20 });

    // Upstream ordering: ManaCostAsEnergyShieldCost derives ES base cost BEFORE Mana-specific
    // cost modifiers and applies ES-specific / generic Cost modifiers independently.
    const manaIncDb = supportDb('poe2_derangesupport').db;
    manaIncDb.addMod(mod('ManaCost', 100, 'INC'));
    expect(costs(manaIncDb)).toMatchObject({ manaCost: 40, energyShieldCost: 20 });
    expect(costs(manaIncDb, { continuous: true })).toMatchObject({ manaPerSecond: 40, energyShieldPerSecond: 20 });

    const manaEffDb = supportDb('poe2_derangesupport').db;
    manaEffDb.addMod(mod('ManaCostEfficiency', 100, 'INC'));
    expect(costs(manaEffDb)).toMatchObject({ manaCost: 10, energyShieldCost: 20 });

    const esModDb = supportDb('poe2_derangesupport').db;
    esModDb.addMod(mod('ESCost', 50, 'INC'));
    expect(costs(esModDb)).toMatchObject({ manaCost: 20, energyShieldCost: 30 });
    esModDb.addMod(mod('ESCostEfficiency', 50, 'INC'));
    expect(costs(esModDb)).toMatchObject({ manaCost: 20, energyShieldCost: 20 });

    const genericCostDb = supportDb('poe2_derangesupport').db;
    genericCostDb.addMod(mod('Cost', 100, 'INC'));
    expect(costs(genericCostDb)).toMatchObject({ manaCost: 40, energyShieldCost: 40 });

    // Full build with shipped Essence Drain + Derange reproduces 57/57 -> 114/57 under +100% Mana Cost.
    const baseEd = build([group('ed', ['poe2_essencedrain', 'poe2_derangesupport'])]);
    const baseEdOut = calculateBuild(baseEd).offence;
    expect(baseEdOut.manaCost).toBe(57);
    expect(baseEdOut.energyShieldCost).toBe(57);

    const manaIncEd = build([group('ed', ['poe2_essencedrain', 'poe2_derangesupport'])]);
    manaIncEd.config.customMods = '100% increased Mana Cost of Skills';
    const manaIncEdOut = calculateBuild(manaIncEd).offence;
    expect(manaIncEdOut.manaCost).toBe(114);
    expect(manaIncEdOut.energyShieldCost).toBe(57);

    const manaEffEd = build([group('ed', ['poe2_essencedrain', 'poe2_derangesupport'])]);
    manaEffEd.config.customMods = '100% increased Mana Cost Efficiency';
    const manaEffEdOut = calculateBuild(manaEffEd).offence;
    expect(manaEffEdOut.manaCost).toBeLessThan(57);
    expect(manaEffEdOut.energyShieldCost).toBe(57);

    // Direct ESPercentCost / ESPercentPerMinuteCost stay in the post-modifier flat bucket and preserve fractions.
    const fracPctDb = new ModDB();
    fracPctDb.addMod(mod('ESPercentCost', 0.5));
    fracPctDb.addMod(mod('ESPercentPerMinuteCost', 30));
    expect(costs(fracPctDb)).toMatchObject({ energyShieldPercentCost: 0.5, energyShieldPercentPerSecond: 0.5 });

    const flatPctDb = new ModDB();
    flatPctDb.addMod(mod('ESPercentCost', 3));
    flatPctDb.addMod(mod('ESCost', 100, 'INC'));
    expect(costs(flatPctDb)).toMatchObject({ energyShieldPercentCost: 3 });
    flatPctDb.addMod(mod('SpellCostESInsteadOfMana', true, 'FLAG'));
    expect(costs(flatPctDb)).toMatchObject({ energyShieldPercentCost: 3 });
  });
});

describe('PoE 2 1.0 #2778 conditional support damage', () => {
  it.each([['poe2_chainsupport', 0.7], ['poe2_chainsupporttwo', 0.5], ['poe2_chainsupportthree', 0.6]] as const)(
    '%s penalizes chained hits only, leaving the chain count unconditional', (id, more) => {
      const { db } = supportDb(id);
      expect(db.sum('BASE', 'ChainCountMax')).toBe(id === 'poe2_chainsupport' ? 1 : 2);
      db.setStat('Chain', 0); expect(db.more('Damage', ModFlag.Hit)).toBe(1);
      db.setStat('Chain', 1); expect(db.more('Damage', ModFlag.Hit)).toBe(more);
      expect(db.more('Damage', ModFlag.Dot)).toBe(1);
      const b = build([group('main', ['poe2_spark', id])]);
      const before = calculateBuild(b).offence.averageHit;
      b.config.rawInputs = { skillChainCount: 99 };
      expect(calculateBuild(b).offence.averageHit / before).toBeCloseTo(more, 4);
    });

  it('Adhesive II uses the upstream seconds multiplier, floors fractional seconds and caps total damage', () => {
    const { db } = supportDb('poe2_adhesivegrenadessupporttwo');
    for (const [seconds, expected] of [[0, 1], [0.5, 1], [1, 1.1], [2, 1.2], [4, 1.4], [99, 1.4]] as const) {
      db.setMultiplier('GrenadeStationarySeconds', seconds);
      expect(db.more('Damage', ModFlag.Hit)).toBeCloseTo(expected!);
      expect(db.more('Damage', ModFlag.Dot)).toBe(1);
    }
    expect(supportDb('poe2_adhesivegrenadessupport').db.more('Damage')).toBe(1);
    const b = build([group('main', ['poe2_explosivegrenade', 'poe2_adhesivegrenadessupporttwo'])]);
    b.items.weapon = { id: 'weapon', name: 'Synthetic crossbow', baseName: 'Synthetic crossbow', rarity: 'RARE',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
      weaponStats: { weaponType: 'Crossbow', twoHanded: true, physicalMin: 100, physicalMax: 100,
        attacksPerSecond: 1, critChance: 5 } };
    b.equipped['Weapon 1'] = 'weapon';
    const before = calculateBuild(b).offence.averageHit;
    expect(before).toBeGreaterThan(0);
    b.config.adhesiveGrenadesStationary = 2;
    expect(calculateBuild(b).offence.averageHit / before).toBeCloseTo(1.2, 4);
  });

  it('round-trips canonical and legacy Adhesive stationary values with one XML input', () => {
    for (const value of [0, 0.5, 2, 99]) {
      const b = build(); b.config.adhesiveGrenadesStationary = value;
      b.config.rawInputs = { adhesiveGrenadesStationary: 123 };
      const xml = buildToPobXml(b);
      expect(xml.match(/name="adhesiveGrenadesStationary"/g)).toHaveLength(1);
      expect(xmlToBuild(xml).config.adhesiveGrenadesStationary).toBe(value);
    }
    const b = build(); b.config.rawInputs = { adhesiveGrenadesStationary: 0.5 };
    expect(xmlToBuild(buildToPobXml(b)).config.adhesiveGrenadesStationary).toBe(0.5);
  });

  it('exposes the bilingual stationary control only with active Adhesive II or customized input', () => {
    const b = build();
    expect(analyzeConfigRelevance(b).byId.adhesiveGrenadesStationary?.visible).toBe(false);
    b.skills.push(group('grenade', ['poe2_explosivegrenade', 'poe2_adhesivegrenadessupporttwo']));
    expect(analyzeConfigRelevance(b).byId.adhesiveGrenadesStationary).toMatchObject({ visible: true,
      labelEn: '# of seconds stationary', labelZhCn: '手雷停留秒数', labelZhTw: '手榴彈停留秒數' });
    b.skills[1]!.enabled = false;
    expect(analyzeConfigRelevance(b).byId.adhesiveGrenadesStationary?.visible).toBe(false);
  });

  it.each([
    ['en', '# of seconds stationary', 'Energy Shield Cost', 'Energy Shield /s'],
    ['zh-CN', '手雷停留秒数', '能量护盾消耗', '每秒能量护盾消耗'],
    ['zh-TW', '手榴彈停留秒數', '能量護盾消耗', '每秒能量護盾消耗'],
  ] as const)('renders stationary and ES cost controls in %s', (locale, stationary, upfront, sustained) => {
    store.build = build([group('main', ['poe2_explosivegrenade', 'poe2_adhesivegrenadessupporttwo'])]);
    store.calc = calculateBuild(store.build); store.locale = locale;
    expect(renderToStaticMarkup(createElement(ConfigTab))).toContain(stationary);
    store.calc.offence.energyShieldCost = 20;
    store.calc.offence.energyShieldPercentCost = 3;
    store.calc.offence.energyShieldPerSecond = 5;
    store.calc.offence.energyShieldPercentPerSecond = 0.5;
    const html = renderToStaticMarkup(createElement(SidebarStats));
    expect(html).toContain(upfront); expect(html).toContain(sustained);
    expect(html).toContain('20 + 3%'); expect(html).toContain('5/s + 0.5%/s');
  });

  it.each(['poe2_swiftafflictionsupport', 'poe2_swiftafflictionsupporttwo'])(
    '%s scales DoT and damaging ailment magnitude without affecting Shock or Chill', id => {
      const { db } = supportDb(id);
      expect(db.more('Damage', ModFlag.Dot)).toBe(1.3);
      for (const kw of [KeywordFlag.Poison, KeywordFlag.Bleed, KeywordFlag.Ignite]) {
        expect(db.more('AilmentMagnitude', ModFlag.Ailment, kw)).toBe(1.3);
      }
      expect(db.more('AilmentMagnitude', ModFlag.Hit, KeywordFlag.Lightning)).toBe(1);
      expect(db.more('AilmentMagnitude', ModFlag.Hit, KeywordFlag.Cold)).toBe(1);
    });

  it('matches Acrimony, Chaos Attunement, Crescendo II and Heavy Projectiles constants and scopes', () => {
    expect(supportDb('poe2_acrimonysupport').db.more('Damage', ModFlag.Dot)).toBe(1.2);
    const chaos = supportDb('poe2_addedchaosdamagesupport').db;
    expect(chaos.sum('BASE', 'DamageGainAsChaos')).toBe(20);
    for (const type of ['Physical', 'Cold', 'Fire', 'Lightning']) expect(chaos.more(`${type}Damage`)).toBe(1);
    const crescendo = supportDb('poe2_crescendosupporttwo').db;
    expect(crescendo.sum('INC', 'Speed', ModFlag.Attack)).toBe(25);
    expect(crescendo.more('Speed', ModFlag.Attack)).toBe(1);
    crescendo.setCondition('FinalStrike', true); expect(crescendo.sum('INC', 'Speed', ModFlag.Attack)).toBe(0);
    for (const [id, speed, damage] of [['poe2_heavyprojectilesisupport', 0.75, 1.1], ['poe2_heavyprojectilesiisupport', 0.7, 1.15]] as const) {
      const { db } = supportDb(id);
      expect(db.more('ProjectileSpeed')).toBe(speed);
      expect(db.more('Damage', ModFlag.Projectile)).toBe(damage);
      expect(db.more('Damage', ModFlag.Melee)).toBe(1);
    }
  });

  it('keeps the remaining changed support constants and conditions aligned with upstream', () => {
    for (const id of ['poe2_cullingstrikesupport', 'poe2_cullingstrikesupporttwo']) {
      const { db } = supportDb(id); expect(db.flag('CanCull')).toBe(false);
      db.setCondition('EnemyRareOrUnique', true); expect(db.flag('CanCull')).toBe(true);
    }
    for (const id of ['poe2_bitingfrostsupport', 'poe2_bitingfrostsupporttwo']) {
      const { db } = supportDb(id); expect(db.more('Damage')).toBe(1);
      db.setCondition('EnemyFrozen', true); db.setCondition('EnemyUnique', true);
      expect(db.more('Damage')).toBe(1.4);
    }
    expect(supportDb('poe2_astralprojectionsupport').db.more('AreaOfEffect')).toBe(1);
    expect(supportDb('poe2_atzirisalluresupport').db.more('CurseEffect')).toBe(1);
    expect(supportDb('poe2_delayedreactionsupport').db.more('Duration')).toBe(1);
    expect(supportDb('poe2_wallfortresstwo').db.more('AreaOfEffect')).toBe(1);
    expect(supportDb('poe2_magnifiedareasupporttwo').db.sum('INC', 'AreaOfEffect')).toBe(45);
    const window = supportDb('poe2_windowofopportunitysupporttwo').db;
    window.setCondition('PerfectTiming', true); expect(window.more('Damage')).toBe(1.45);
    expect(window.sum('BASE', 'EvasionGainAsDeflection')).toBe(0);
    const { db: arakaali } = supportDb('poe2_arakaalislustsupport');
    arakaali.setMultiplier('PoisonStacks', 10); expect(arakaali.more('Damage', ModFlag.Hit)).toBe(1.4);
    const { db: tempo } = supportDb('poe2_tempestuoustemposupport');
    tempo.setMultiplier('DifferentElementalSkillUsedRecently', 3); expect(tempo.more('ElementalDamage')).toBe(1.36);
    for (const [id, flag, condition] of [['poe2_pursuitsupportthree', ModFlag.Melee, 'HitProjectileRecently'],
      ['poe2_retreatsupportthree', ModFlag.Projectile, 'HitMeleeRecently']] as const) {
      const { db } = supportDb(id); db.setCondition(condition, true); expect(db.more('Damage', flag)).toBe(1.35);
    }
  });

  it('Rakiata resistance inversion requires Empowered', () => {
    const b = build([group('main', ['poe2_spark', 'poe2_rakiatasflowsupport'])]);
    b.config.enemyLightningResist = 50;
    b.config.rawInputs = { conditionEmpowered: false };
    const before = calculateBuild(b).offence.averageHit;
    b.config.rawInputs.conditionEmpowered = true;
    expect(calculateBuild(b).offence.averageHit / before).toBeCloseTo(3, 4);
  });

  it('Inhibitor grants a single 15% more bonus for one or all charge types', () => {
    const { db } = supportDb('poe2_chargeinhibitionsupport');
    expect(db.more('Damage')).toBe(1);
    for (const type of ['PowerCharge', 'FrenzyCharge', 'EnduranceCharge']) {
      db.setMultiplier(type, 3);
      db.setMultiplier('TotalCharges', ['PowerCharge', 'FrenzyCharge', 'EnduranceCharge'].reduce(
        (sum, name) => sum + (db.getEvalContext().multipliers[name] ?? 0), 0));
      expect(db.more('Damage')).toBe(1.15);
    }
    const b = build([group('main', ['poe2_spark', 'poe2_chargeinhibitionsupport'])]);
    b.config.usePowerCharges = false; b.config.useFrenzyCharges = false; b.config.useEnduranceCharges = false;
    const before = calculateBuild(b).offence.averageHit;
    b.config.usePowerCharges = true; b.config.powerCharges = 3;
    expect(runCalcSetup(b).db.getEvalContext().multipliers.PowerCharge).toBe(3);
    expect(calculateBuild(b).offence.averageHit / before).toBeCloseTo(1.15, 4);
    b.config.useFrenzyCharges = true; b.config.frenzyCharges = 3;
    b.config.useEnduranceCharges = true; b.config.enduranceCharges = 3;
    expect(calculateBuild(b).offence.averageHit / before).toBeCloseTo(1.15, 4);
  });
});

describe('PoE 2 1.0 #2778 minions and support-granted debuffs', () => {
  it('Muster counts distinct persistent undead; other persistent-minion callers retain their count', () => {
    const defs = new Map<string, GemDefinition>();
    for (const [id, types] of [['arsonist', ['Minion', 'Persistent', 'CreatesUndeadMinion']],
      ['sniper', ['Minion', 'Persistent', 'CreatesUndeadMinion']], ['companion', ['Minion', 'Persistent']],
      ['husk', ['Minion', 'CreatesUndeadMinion']]] as const) {
      defs.set(id, { ...lookup('poe2_spark')!, id, skillTypes: [...types] });
    }
    const groups = [group('main', ['arsonist', 'arsonist', 'sniper', 'companion', 'husk'])];
    const get = (id: string) => defs.get(id);
    expect(resolvePoe2PersistentMinionTypes(groups, 1, get)).toBe(3);
    expect(resolvePoe2PersistentUndeadMinionTypes(groups, 1, get)).toBe(2);
    const { minion } = supportDb('poe2_mustersupport');
    minion.setMultiplier('PersistentUndeadMinionTypes', 2);
    expect(minion.more('Damage')).toBe(1.14);
    const realGroups = [group('undead', ['poe2_skeletalarsonist', 'poe2_skeletalarsonist', 'poe2_skeletalsniper',
      'poe2_raisehusk', 'poe2_tamebeast'])];
    expect(resolvePoe2PersistentUndeadMinionTypes(realGroups, 1, lookup)).toBe(2);
    expect(runCalcSetup(build(realGroups)).db.getEvalContext().multipliers.PersistentUndeadMinionTypes).toBe(2);
    groups[0]!.weaponSets = [2];
    expect(resolvePoe2PersistentUndeadMinionTypes(groups, 1, get)).toBe(0);
  });

  it('Decaying Hex has exactly one enemy chaos debuff only when a valid Curse triggers it', () => {
    const support = lookup('poe2_decayinghexsupport')!;
    expect(support.compiledMods ?? []).toHaveLength(0);
    expect(resolvePoe2SupportGrantedEffects(support, lookup)[0]!.compiledMods).toEqual([
      { name: 'Multiplier:ChaosDebuff', type: 'BASE', value: 1, flags: 0, keywordFlags: 0, target: 'enemy' },
    ]);
    for (const [ids, count] of [[['poe2_despair', support.id], 1], [[support.id], 0],
      [['poe2_spark', support.id], 0]] as const) {
      const b = build([group('effigy', ['poe2_darkeffigy']), group('curse', [...ids])]);
      const setup = runCalcSetup(b);
      expect(setup.auraEnemyDb.sum('BASE', 'Multiplier:ChaosDebuff')).toBe(count);
      const buses = splitModDBIntoActorBuses(setup.db, { game: 'poe2' });
      buses.enemyDb = setup.auraEnemyDb.clone();
      const defence = calculateBuild(b).defence;
      const effigy = resolveActiveSkill({ baseBuses: buses, build: b, _defence: defence, squireBridgedSupports: [], uniqueGearResult: undefined, mainGroup: b.skills[0]! });
      expect(primePoe2ChaosDebuffs(effigy.skillDb, effigy.groupEnemyDb, buses.enemyDb, effigy.activeDef!.id)).toBe(count);
      expect(effigy.skillDb.getEvalContext().multipliers.ChaosDebuff).toBe(count);
      effigy.groupEnemyDb.setCondition('Poisoned', true);
      expect(primePoe2ChaosDebuffs(effigy.skillDb, effigy.groupEnemyDb, buses.enemyDb, effigy.activeDef!.id)).toBe(count + 1);
      if (count) {
        const selected = { ...b.skills[1]!, mainActiveSkillIndex: 2 };
        const hex = resolveActiveSkill({ baseBuses: buses, build: b, _defence: defence, squireBridgedSupports: [], uniqueGearResult: undefined, mainGroup: selected });
        expect(hex.groupEnemyDb.sum('BASE', 'Multiplier:ChaosDebuff')).toBe(2);
        expect(primePoe2ChaosDebuffs(hex.skillDb, hex.groupEnemyDb, buses.enemyDb, hex.activeDef!.id)).toBe(1);
        expect(hex.skillDb.getEvalContext().multipliers.ChaosDebuff).toBe(1);
      }
      const effects = enumerateGroupActiveSkills('poe2', b.skills[1]!, lookup).filter(e => e.supportInstanceId);
      expect(effects).toHaveLength(count);
      // Repeated calculation and selecting the triggered skill must not add another global effect.
      computeOffence(b, setup.db, calculateBuild(b).defence, undefined, 0, setup.auraMinionDb, setup.auraEnemyDb);
      expect(setup.auraEnemyDb.sum('BASE', 'Multiplier:ChaosDebuff')).toBe(count);
    }
    const b = build([group('main', ['poe2_despair', support.id]), group('duplicate', ['poe2_despair', support.id])]);
    b.skills[0]!.mainActiveSkillIndex = 2;
    expect(runCalcSetup(b).auraEnemyDb.sum('BASE', 'Multiplier:ChaosDebuff')).toBe(1);
    expect(calculateBuild(b).offence.mainSkillName.en).toBe('Profane Decay');
  });

  it('Elemental Discharge uses level damage and only the types of consumed ailments', () => {
    const [effect] = resolvePoe2SupportGrantedEffects(lookup('poe2_elementaldischarge')!, lookup);
    expect(effect!.name).toEqual(lookup('poe2_elementaldischarge')!.name);
    expect(effect!.levelScaling![1]!.baseDamage).toEqual({ Fire: [6, 9], Lightning: [1, 15], Cold: [16, 23] });
    expect(effect!.baseDamage).toEqual({ Fire: [301, 451], Lightning: [38, 714], Cold: [751, 1127] });
    const { playerDb, enemyDb, minionDb } = splitModDBIntoActorBuses(new ModDB(), { game: 'poe2' });
    injectCompiledGemMods(playerDb, enemyDb, minionDb, effect!.compiledMods!, 'Elemental Discharge');
    for (const type of ['Fire', 'Cold', 'Lightning']) expect(playerDb.flag(`DealNo${type}`)).toBe(true);
    playerDb.setCondition('IgniteConsumed', true);
    expect(playerDb.flag('DealNoFire')).toBe(false);
    expect(playerDb.flag('DealNoCold')).toBe(true);
  });
});

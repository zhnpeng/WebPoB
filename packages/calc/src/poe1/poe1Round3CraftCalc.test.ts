import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  KeywordFlag,
  ModFlag,
  type Build,
  type GemDefinition,
  type Item,
} from '@webpob/core';
import {
  createSamplePoe1Build,
  getGemsForGame,
  setRegisteredGems,
} from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { parseModLine, parseModLineWithProvenance } from '../modParser.js';

const SYNTH_GEMS: GemDefinition[] = [
  {
    id: 'poe1_r3_bow_attack',
    game: 'poe1',
    name: { en: 'Synthetic Split Arrow', zh: '合成裂空箭' },
    category: 'active',
    color: 'green',
    tags: ['attack', 'projectile', 'bow'],
    skillTypes: ['Attack', 'Projectile', 'Bow'],
    modFlags: ModFlag.Attack | ModFlag.Projectile | ModFlag.Bow | ModFlag.Hit,
    keywordFlags: KeywordFlag.Attack | KeywordFlag.Hit,
    stats: [],
    compiledMods: [
      { name: 'PhysicalMin', type: 'BASE', value: 100, flags: 0, keywordFlags: 0 },
      { name: 'PhysicalMax', type: 'BASE', value: 100, flags: 0, keywordFlags: 0 },
    ],
  },
  {
    id: 'poe1_r3_cold_spell',
    game: 'poe1',
    name: { en: 'Synthetic Cold Bolt', zh: '合成冰霜弹' },
    category: 'active',
    color: 'blue',
    tags: ['spell', 'projectile', 'cold'],
    skillTypes: ['Spell', 'Projectile', 'Cold'],
    modFlags: ModFlag.Spell | ModFlag.Projectile | ModFlag.Hit,
    keywordFlags: KeywordFlag.Spell | KeywordFlag.Hit | KeywordFlag.Cold,
    stats: [],
    skillData: { castTime: 1.0, critChance: 0 },
    compiledMods: [
      { name: 'ColdMin', type: 'BASE', value: 100, flags: 0, keywordFlags: 0 },
      { name: 'ColdMax', type: 'BASE', value: 100, flags: 0, keywordFlags: 0 },
    ],
  },
  {
    id: 'poe1_r3_phys_spell',
    game: 'poe1',
    name: { en: 'Synthetic Phys Pulse', zh: '合成物理脉冲' },
    category: 'active',
    color: 'blue',
    tags: ['spell', 'physical'],
    skillTypes: ['Spell', 'Physical'],
    modFlags: ModFlag.Spell | ModFlag.Hit,
    keywordFlags: KeywordFlag.Spell | KeywordFlag.Hit | KeywordFlag.Physical,
    stats: [],
    skillData: { castTime: 1.0, critChance: 0 },
    compiledMods: [
      { name: 'PhysicalMin', type: 'BASE', value: 200, flags: 0, keywordFlags: 0 },
      { name: 'PhysicalMax', type: 'BASE', value: 200, flags: 0, keywordFlags: 0 },
    ],
  },
  {
    id: 'poe1_r3_pure_dot_spell',
    game: 'poe1',
    name: { en: 'Synthetic Righteous Fire', zh: '合成正义之火' },
    category: 'active',
    color: 'blue',
    tags: ['spell', 'area', 'fire'],
    skillTypes: ['Area', 'AreaSpell', 'Buff', 'CausesBurning', 'DamageOverTime', 'Fire', 'Spell'],
    modFlags: ModFlag.Spell | ModFlag.Area | ModFlag.Hit,
    keywordFlags: KeywordFlag.Spell | KeywordFlag.Fire,
    stats: [],
    skillData: { castTime: 1.0, critChance: 0 },
    compiledMods: [],
  },
  {
    id: 'poe1_r3_determination',
    game: 'poe1',
    name: { en: 'Determination', zh: '坚定' },
    category: 'active',
    color: 'red',
    tags: ['aura', 'spell', 'aoe'],
    skillTypes: ['Aura', 'Spell', 'Area', 'HasReservation'],
    modFlags: ModFlag.Spell | ModFlag.Area,
    keywordFlags: KeywordFlag.Aura,
    manaReservationPct: 50,
    stats: [],
    compiledMods: [
      { name: 'Armour', type: 'BASE', value: 1000, flags: 0, keywordFlags: 0, target: 'player' },
    ],
  },
  {
    id: 'poe1_r3_hatred',
    game: 'poe1',
    name: { en: 'Hatred', zh: '憎恨' },
    category: 'active',
    color: 'green',
    tags: ['aura', 'spell', 'aoe', 'cold'],
    skillTypes: ['Aura', 'Spell', 'Area', 'Cold', 'HasReservation'],
    modFlags: ModFlag.Spell | ModFlag.Area,
    keywordFlags: KeywordFlag.Aura,
    manaReservationPct: 50,
    stats: [],
    compiledMods: [
      {
        name: 'PhysicalDamageGainAsCold',
        type: 'BASE',
        value: 20,
        flags: 0,
        keywordFlags: 0,
        target: 'player',
      },
    ],
  },
  {
    id: 'poe1_r3_bone_offering',
    game: 'poe1',
    name: { en: 'Bone Offering', zh: '骸骨奉献' },
    category: 'active',
    color: 'blue',
    tags: ['spell', 'minion', 'duration'],
    skillTypes: ['Spell', 'Minion', 'Duration', 'Offering'],
    modFlags: ModFlag.Spell,
    keywordFlags: KeywordFlag.Spell,
    stats: [],
    compiledMods: [
      { name: 'BlockChance', type: 'BASE', value: 20, flags: 0, keywordFlags: 0, target: 'player' },
      { name: 'SpellBlockChance', type: 'BASE', value: 20, flags: 0, keywordFlags: 0, target: 'player' },
    ],
  },
];

let originalPoe1Gems: GemDefinition[] = [];

beforeAll(() => {
  originalPoe1Gems = [...getGemsForGame('poe1')];
  const merged = new Map<string, GemDefinition>();
  for (const g of originalPoe1Gems) merged.set(g.id, g);
  for (const g of SYNTH_GEMS) merged.set(g.id, g);
  setRegisteredGems('poe1', [...merged.values()]);
});

afterAll(() => {
  setRegisteredGems('poe1', originalPoe1Gems);
});

function makeBaseBuild(opts: {
  mainGemId?: string;
  extraSkillGroups?: Build['skills'];
  items?: Record<string, Item>;
  equipped?: Build['equipped'];
  enemyIsBoss?: Build['config']['enemyIsBoss'];
  customMods?: string;
  configOverrides?: Partial<Build['config']>;
} = {}): Build {
  const sample = createSamplePoe1Build();
  const mainGemId = opts.mainGemId ?? 'poe1_r3_bow_attack';
  const defaultBow: Item = {
    id: 'w1',
    name: 'Synthetic Bow',
    baseName: 'Short Bow',
    rarity: 'RARE',
    slotType: 'Weapon 1',
    quality: 0,
    implicits: [],
    explicits: ["Hits can't be Evaded"],
    weaponStats: {
      physicalMin: 100,
      physicalMax: 100,
      critChance: 5,
      attacksPerSecond: 1.5,
      weaponType: 'Bow',
      twoHanded: true,
    },
    rawText: '',
  };
  const items: Record<string, Item> = {
    ...(mainGemId === 'poe1_r3_bow_attack' ? { w1: defaultBow } : {}),
    ...(opts.items ?? {}),
  };
  const equipped: Build['equipped'] = {
    ...(mainGemId === 'poe1_r3_bow_attack' ? { 'Weapon 1': 'w1' } : {}),
    ...(opts.equipped ?? {}),
  };
  return {
    ...sample,
    ascendancyId: '',
    bandit: 'None',
    level: 90,
    items,
    equipped,
    activeFlaskSlots: {},
    tree: { ...sample.tree, allocatedNodeIds: [], masteryEffects: {}, socketedJewels: {} },
    skills: [
      {
        id: 'main',
        label: 'Main',
        enabled: true,
        gems: [
          {
            instanceId: 'active-main',
            gemId: mainGemId,
            level: 20,
            quality: 0,
            enabled: true,
          },
        ],
      },
      ...(opts.extraSkillGroups ?? []),
    ],
    mainSkillGroupId: 'main',
    config: {
      ...sample.config,
      enemyIsBoss: opts.enemyIsBoss ?? 'None',
      enemyArmour: 0,
      enemyEvasion: 0,
      enemyFireResist: 0,
      enemyColdResist: 0,
      enemyLightningResist: 0,
      enemyChaosResist: 0,
      usePowerCharges: false,
      useFrenzyCharges: false,
      useEnduranceCharges: false,
      onslaught: false,
      buffArcaneSurge: false,
      enemyIntimidated: false,
      enemyUnnerved: false,
      enemyShocked: false,
      shockValue: 0,
      enemyChilled: false,
      conditionLowLife: false,
      customMods: opts.customMods ?? '',
      rawInputs: {},
      ...(opts.configOverrides ?? {}),
    },
  };
}

describe('Round 3 PoE 1 Craft & Equipment Calc Semantic Coverage', () => {
  describe('1. Eldritch Presence Compositional Wrapper (Pinnacle Atlas Boss & Unique Enemy)', () => {
    it('parses Pinnacle Boss and Unique Enemy presence wrappers cleanly without infinite recursion', () => {
      expect(
        parseModLine(
          'While a Pinnacle Atlas Boss is in your Presence, 8% increased Action Speed',
          'Item (Boots): Exarch Boots [Implicit]',
          { game: 'poe1' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'ActionSpeed',
          type: 'INC',
          value: 8,
          tags: [{ type: 'Condition', var: 'EnemyPinnacleBoss' }],
        }),
      ]);

      expect(
        parseModLine(
          'While a Unique Enemy is in your Presence, +3% to maximum Cold Resistance',
          'Item (Body Armour): Eater Chest [Implicit]',
          { game: 'poe1' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'ColdResistMax',
          type: 'BASE',
          value: 3,
          tags: [{ type: 'Condition', var: 'EnemyRareOrUnique' }],
        }),
      ]);

      expect(
        parseModLine(
          'While a Pinnacle Atlas Boss is in your Presence, Determination has 35% increased Aura Effect',
          'Item (Body Armour): Eater Chest [Implicit]',
          { game: 'poe1' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'AuraEffect:Determination',
          type: 'INC',
          value: 35,
          tags: [{ type: 'Condition', var: 'EnemyPinnacleBoss' }],
        }),
      ]);

      // Recursion guard: doubled prefix must terminate cleanly without stack overflow
      expect(() =>
        parseModLine(
          'While a Pinnacle Atlas Boss is in your Presence, While a Pinnacle Atlas Boss is in your Presence, 8% increased Action Speed',
          'Test',
          { game: 'poe1' },
        ),
      ).not.toThrow();
    });

    it('activates Pinnacle Boss Action Speed ONLY on Pinnacle Boss (not Normal or Guardian)', () => {
      const boots: Item = {
        id: 'boots1',
        name: 'Exarch Boots',
        baseName: 'Titan Greaves',
        rarity: 'RARE',
        slotType: 'Boots',
        quality: 0,
        implicits: ['While a Pinnacle Atlas Boss is in your Presence, 8% increased Action Speed'],
        explicits: [],
        rawText: '',
      };
      const baseNormal = calculateBuild(makeBaseBuild({ enemyIsBoss: 'None' })).offence.speed;
      const withBootsNormal = calculateBuild(
        makeBaseBuild({
          enemyIsBoss: 'None',
          items: { boots1: boots },
          equipped: { Boots: 'boots1' },
        }),
      ).offence.speed;
      const withBootsGuardian = calculateBuild(
        makeBaseBuild({
          enemyIsBoss: 'Guardian',
          items: { boots1: boots },
          equipped: { Boots: 'boots1' },
        }),
      ).offence.speed;
      const withBootsPinnacle = calculateBuild(
        makeBaseBuild({
          enemyIsBoss: 'Pinnacle',
          items: { boots1: boots },
          equipped: { Boots: 'boots1' },
        }),
      ).offence.speed;

      expect(withBootsNormal).toBeCloseTo(baseNormal, 4);
      expect(withBootsGuardian).toBeCloseTo(baseNormal, 4);
      expect(withBootsPinnacle / baseNormal).toBeCloseTo(1.08, 3);
    });

    it('activates Unique Enemy +3% max Cold Res on Guardian & Pinnacle, stays inactive on Normal', () => {
      const body: Item = {
        id: 'body1',
        name: 'Eater Chest',
        baseName: 'Simple Robe',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 0,
        implicits: ['While a Unique Enemy is in your Presence, +3% to maximum Cold Resistance'],
        explicits: ['+150% to Cold Resistance'],
        rawText: '',
      };
      const normalDef = calculateBuild(
        makeBaseBuild({
          enemyIsBoss: 'None',
          items: { body1: body },
          equipped: { 'Body Armour': 'body1' },
        }),
      ).defence;
      const guardianDef = calculateBuild(
        makeBaseBuild({
          enemyIsBoss: 'Guardian',
          items: { body1: body },
          equipped: { 'Body Armour': 'body1' },
        }),
      ).defence;
      const pinnacleDef = calculateBuild(
        makeBaseBuild({
          enemyIsBoss: 'Pinnacle',
          items: { body1: body },
          equipped: { 'Body Armour': 'body1' },
        }),
      ).defence;

      expect(normalDef.coldResist).toBe(75);
      expect(normalDef.coldMaxResist).toBe(75);
      expect(guardianDef.coldResist).toBe(78);
      expect(guardianDef.coldMaxResist).toBe(78);
      expect(pinnacleDef.coldResist).toBe(78);
      expect(pinnacleDef.coldMaxResist).toBe(78);
    });

    it('gates Pinnacle Boss Determination Aura Effect strictly on Pinnacle Boss', () => {
      const body: Item = {
        id: 'body1',
        name: 'Eater Chest',
        baseName: 'Simple Robe',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 0,
        implicits: [
          'While a Pinnacle Atlas Boss is in your Presence, Determination has 35% increased Aura Effect',
        ],
        explicits: [],
        rawText: '',
      };
      const detGroup: Build['skills'] = [
        {
          id: 'det',
          label: 'Determination',
          enabled: true,
          gems: [{ instanceId: 'g-det', gemId: 'poe1_r3_determination', level: 20, quality: 0, enabled: true }],
        },
      ];
      const normalArmour = calculateBuild(
        makeBaseBuild({
          enemyIsBoss: 'None',
          extraSkillGroups: detGroup,
          items: { body1: body },
          equipped: { 'Body Armour': 'body1' },
        }),
      ).defence.armour;
      const guardianArmour = calculateBuild(
        makeBaseBuild({
          enemyIsBoss: 'Guardian',
          extraSkillGroups: detGroup,
          items: { body1: body },
          equipped: { 'Body Armour': 'body1' },
        }),
      ).defence.armour;
      const pinnacleArmour = calculateBuild(
        makeBaseBuild({
          enemyIsBoss: 'Pinnacle',
          extraSkillGroups: detGroup,
          items: { body1: body },
          equipped: { 'Body Armour': 'body1' },
        }),
      ).defence.armour;

      expect(normalArmour).toBe(1000);
      expect(guardianArmour).toBe(1000);
      expect(pinnacleArmour).toBe(1350);
    });
  });

  describe('2. Specific Aura & Offering Effect (Eldritch Body Armour & Corrupted Implicits)', () => {
    it.each([
      ['Anger', 'AuraEffect:Anger'],
      ['Determination', 'AuraEffect:Determination'],
      ['Discipline', 'AuraEffect:Discipline'],
      ['Grace', 'AuraEffect:Grace'],
      ['Hatred', 'AuraEffect:Hatred'],
      ['Haste', 'AuraEffect:Haste'],
      ['Malevolence', 'AuraEffect:Malevolence'],
      ['Precision', 'AuraEffect:Precision'],
      ['Pride', 'AuraEffect:Pride'],
      ['Purity of Elements', 'AuraEffect:Purity of Elements'],
      ['Purity of Fire', 'AuraEffect:Purity of Fire'],
      ['Purity of Ice', 'AuraEffect:Purity of Ice'],
      ['Purity of Lightning', 'AuraEffect:Purity of Lightning'],
      ['Vitality', 'AuraEffect:Vitality'],
      ['Wrath', 'AuraEffect:Wrath'],
      ['Zealotry', 'AuraEffect:Zealotry'],
    ] as const)('parses "%s has 35%% increased Aura Effect" -> %s', (auraName, expectedStat) => {
      expect(
        parseModLine(`${auraName} has 35% increased Aura Effect`, 'Item (Body Armour): Chest [Implicit]', {
          game: 'poe1',
        }),
      ).toEqual([
        expect.objectContaining({
          name: expectedStat,
          type: 'INC',
          value: 35,
        }),
      ]);
    });

    it.each(['Bone Offering', 'Flesh Offering', 'Spirit Offering'] as const)(
      'parses "%s has 35%% increased Effect" -> OfferingEffect:%s INC 35',
      (offeringName) => {
        expect(
          parseModLine(`${offeringName} has 35% increased Effect`, 'Item (Body Armour): Chest [Implicit]', {
            game: 'poe1',
          }),
        ).toEqual([
          expect.objectContaining({
            name: `OfferingEffect:${offeringName}`,
            type: 'INC',
            value: 35,
          }),
        ]);
      },
    );

    it('increases live Determination Armour by exact 35% without double-counting', () => {
      const detGroup: Build['skills'] = [
        {
          id: 'det',
          label: 'Determination',
          enabled: true,
          gems: [{ instanceId: 'g-det', gemId: 'poe1_r3_determination', level: 20, quality: 0, enabled: true }],
        },
      ];
      const baseArmour = calculateBuild(makeBaseBuild({ extraSkillGroups: detGroup })).defence.armour;
      const body: Item = {
        id: 'body1',
        name: 'Eldritch Chest',
        baseName: 'Simple Robe',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 0,
        implicits: ['Determination has 35% increased Aura Effect'],
        explicits: [],
        rawText: '',
      };
      const buffedArmour = calculateBuild(
        makeBaseBuild({
          extraSkillGroups: detGroup,
          items: { body1: body },
          equipped: { 'Body Armour': 'body1' },
        }),
      ).defence.armour;

      expect(baseArmour).toBe(1000);
      expect(buffedArmour).toBe(1350);
    });

    it('increases live Hatred Cold DPS by exact 35% without double-counting', () => {
      const hatredGroup: Build['skills'] = [
        {
          id: 'hatred',
          label: 'Hatred',
          enabled: true,
          gems: [{ instanceId: 'g-hatred', gemId: 'poe1_r3_hatred', level: 20, quality: 0, enabled: true }],
        },
      ];
      const baseOff = calculateBuild(
        makeBaseBuild({ mainGemId: 'poe1_r3_phys_spell', extraSkillGroups: hatredGroup }),
      ).offence;
      const body: Item = {
        id: 'body1',
        name: 'Eldritch Chest',
        baseName: 'Simple Robe',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 0,
        implicits: ['Hatred has 35% increased Aura Effect'],
        explicits: [],
        rawText: '',
      };
      const buffedOff = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_phys_spell',
          extraSkillGroups: hatredGroup,
          items: { body1: body },
          equipped: { 'Body Armour': 'body1' },
        }),
      ).offence;

      // Hatred base 20% phys->cold on 200 phys = 40 cold; with +35% Aura Effect -> 27% = 54 cold
      expect(baseOff.damageByType.Cold.average).toBeCloseTo(40, 2);
      expect(buffedOff.damageByType.Cold.average).toBeCloseTo(54, 2);
      expect(buffedOff.hitDps).toBeGreaterThan(baseOff.hitDps);
    });

    it('scales Bone Offering player Block with Mistress of Sacrifice via OfferingEffect', () => {
      const offeringGroup: Build['skills'] = [
        {
          id: 'bo',
          label: 'Bone Offering',
          enabled: true,
          gems: [{ instanceId: 'g-bo', gemId: 'poe1_r3_bone_offering', level: 20, quality: 0, enabled: true }],
        },
      ];
      const baseDef = calculateBuild(
        makeBaseBuild({
          extraSkillGroups: offeringGroup,
          customMods: 'Your Offering Skills also affect you',
        }),
      ).defence;
      const body: Item = {
        id: 'body1',
        name: 'Eldritch Chest',
        baseName: 'Simple Robe',
        rarity: 'RARE',
        slotType: 'Body Armour',
        quality: 0,
        implicits: ['Bone Offering has 35% increased Effect'],
        explicits: [],
        rawText: '',
      };
      const buffedDef = calculateBuild(
        makeBaseBuild({
          extraSkillGroups: offeringGroup,
          customMods: 'Your Offering Skills also affect you',
          items: { body1: body },
          equipped: { 'Body Armour': 'body1' },
        }),
      ).defence;

      expect(baseDef.blockChance).toBe(20);
      expect(buffedDef.blockChance).toBe(27);

      // Cross-offering isolation: Flesh Offering effect must NOT leak onto Bone Offering
      const wrongOfferingBody: Item = {
        ...body,
        implicits: ['Flesh Offering has 50% increased Effect'],
      };
      const wrongDef = calculateBuild(
        makeBaseBuild({
          extraSkillGroups: offeringGroup,
          customMods: 'Your Offering Skills also affect you',
          items: { body1: wrongOfferingBody },
          equipped: { 'Body Armour': 'body1' },
        }),
      ).defence;
      expect(wrongDef.blockChance).toBe(20);
    });
  });

  describe('3. Corrupted / Synthesis / Influence / Incursion / Veiled / Breach Mechanics', () => {
    it('Arrows Chain +1 times adds ChainCountMax (ModFlag.Bow) and boosts bow remaining-chain DPS', () => {
      expect(
        parseModLine('Arrows Chain +1 times', 'Item (Weapon 2): Corrupted Quiver [Implicit]', {
          game: 'poe1',
        }),
      ).toEqual([
        expect.objectContaining({
          name: 'ChainCountMax',
          type: 'BASE',
          value: 1,
          flags: ModFlag.Bow,
        }),
      ]);

      const quiver: Item = {
        id: 'q1',
        name: 'Corrupted Quiver',
        baseName: 'Broadhead Arrow Quiver',
        rarity: 'RARE',
        slotType: 'Weapon 2',
        quality: 0,
        corrupted: true,
        implicits: ['Arrows Chain +1 times'],
        explicits: [],
        rawText: '',
      };
      const chainDamageMod =
        'Projectiles deal 20% increased Damage with Hits and Ailments for each remaining Chain';
      const bowBase = calculateBuild(
        makeBaseBuild({ mainGemId: 'poe1_r3_bow_attack', customMods: chainDamageMod }),
      ).offence.hitDps;
      const bowChained = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_bow_attack',
          customMods: chainDamageMod,
          items: { q1: quiver },
          equipped: { 'Weapon 2': 'q1' },
        }),
      ).offence.hitDps;

      expect(bowChained / bowBase).toBeCloseTo(1.2, 3);

      // Must NOT leak onto non-bow spell projectiles
      const spellBase = calculateBuild(
        makeBaseBuild({ mainGemId: 'poe1_r3_cold_spell', customMods: chainDamageMod }),
      ).offence.hitDps;
      const spellWithQuiver = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          customMods: chainDamageMod,
          items: { q1: quiver },
          equipped: { 'Weapon 2': 'q1' },
        }),
      ).offence.hitDps;
      expect(spellWithQuiver).toBeCloseTo(spellBase, 4);
    });

    it('Intimidate & Unnerve on Hit and Permanently Intimidate on Block scale Attack/Spell DPS cleanly', () => {
      expect(
        parseModLine('Intimidate Enemies for 4 seconds on Hit', 'Item (Gloves): Influence Gloves', {
          game: 'poe1',
        }),
      ).toEqual([expect.objectContaining({ name: 'IntimidateOnHit', type: 'FLAG', value: true })]);

      expect(
        parseModLine('15% chance to Intimidate Enemies for 4 seconds on Hit', 'Item (Gloves)', {
          game: 'poe1',
        }),
      ).toEqual([
        expect.objectContaining({ name: 'ChanceToIntimidateOnHit', type: 'BASE', value: 15 }),
      ]);

      expect(
        parseModLine('Permanently Intimidate Enemies on Block', 'Item (Shield)', { game: 'poe1' }),
      ).toEqual([
        expect.objectContaining({
          name: 'IntimidateOnHit',
          type: 'FLAG',
          value: true,
          tags: [{ type: 'Condition', var: 'BlockedRecently' }],
        }),
      ]);

      expect(
        parseModLine('Unnerve Enemies for 4 seconds on Hit', 'Item (Gloves)', { game: 'poe1' }),
      ).toEqual([
        expect.objectContaining({
          name: 'UnnerveOnHitChance',
          type: 'BASE',
          value: 100,
        }),
      ]);

      // Live Intimidate on Hit -> +10% Attack Damage Taken, does not double-stack with config
      const atkBase = calculateBuild(makeBaseBuild({ mainGemId: 'poe1_r3_bow_attack' })).offence
        .averageHit;
      const atkIntim = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_bow_attack',
          customMods: 'Intimidate Enemies for 4 seconds on Hit',
        }),
      ).offence.averageHit;
      const atkIntimAndCfg = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_bow_attack',
          customMods: 'Intimidate Enemies for 4 seconds on Hit',
          configOverrides: { enemyIntimidated: true },
        }),
      ).offence.averageHit;
      expect(atkIntim / atkBase).toBeCloseTo(1.1, 3);
      expect(atkIntimAndCfg).toBeCloseTo(atkIntim, 3);

      // Live Permanently Intimidate on Block -> requires BlockedRecently
      const atkBlockOff = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_bow_attack',
          customMods: 'Permanently Intimidate Enemies on Block',
        }),
      ).offence.averageHit;
      const atkBlockOn = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_bow_attack',
          customMods: 'Permanently Intimidate Enemies on Block',
          configOverrides: { rawInputs: { conditionBlockedRecently: true } },
        }),
      ).offence.averageHit;
      expect(atkBlockOff).toBeCloseTo(atkBase, 3);
      expect(atkBlockOn / atkBase).toBeCloseTo(1.1, 3);

      // Live Unnerve on Hit -> +10% Spell Damage Taken (0% on Attack, gated when inside Pinnacle Presence)
      const spellBase = calculateBuild(
        makeBaseBuild({ mainGemId: 'poe1_r3_cold_spell', enemyIsBoss: 'None' }),
      ).offence.averageHit;
      const spellUnnerve = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          customMods: 'Unnerve Enemies for 4 seconds on Hit',
        }),
      ).offence.averageHit;
      const atkWithUnnerve = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_bow_attack',
          customMods: 'Unnerve Enemies for 4 seconds on Hit',
        }),
      ).offence.averageHit;
      expect(spellUnnerve / spellBase).toBeCloseTo(1.1, 3);
      expect(atkWithUnnerve).toBeCloseTo(atkBase, 3);

      // Unnerve must NOT double-stack with config.enemyUnnerved, duplicate sources, or % chance
      const spellUnnervePlusCfg = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          customMods: 'Unnerve Enemies for 4 seconds on Hit',
          configOverrides: { enemyUnnerved: true },
        }),
      ).offence.averageHit;
      const spellUnnerveDuplicate = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          customMods: 'Unnerve Enemies on Hit\nUnnerve Enemies for 4 seconds on Hit',
        }),
      ).offence.averageHit;
      const spellUnnervePlusChance = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          customMods: '10% chance to Unnerve Enemies for 4 seconds on Hit\nUnnerve Enemies on Hit',
        }),
      ).offence.averageHit;
      expect(spellUnnervePlusCfg).toBeCloseTo(spellUnnerve, 3);
      expect(spellUnnerveDuplicate).toBeCloseTo(spellUnnerve, 3);
      expect(spellUnnervePlusChance).toBeCloseTo(spellUnnerve, 3);

      const spellPresNormal = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          enemyIsBoss: 'None',
          customMods: 'While a Pinnacle Atlas Boss is in your Presence, Unnerve Enemies for 4 seconds on Hit',
        }),
      ).offence.averageHit;
      const spellPresGuardian = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          enemyIsBoss: 'Guardian',
          customMods: 'While a Pinnacle Atlas Boss is in your Presence, Unnerve Enemies for 4 seconds on Hit',
        }),
      ).offence.averageHit;
      const spellPresPinnacle = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          enemyIsBoss: 'Pinnacle',
          customMods: 'While a Pinnacle Atlas Boss is in your Presence, Unnerve Enemies for 4 seconds on Hit',
        }),
      ).offence.averageHit;
      expect(spellPresNormal).toBeCloseTo(spellBase, 3);
      expect(spellPresGuardian).toBeCloseTo(spellBase, 3);
      expect(spellPresPinnacle / spellBase).toBeCloseTo(1.1, 3);
    });

    it('enables Cold & Physical Ignite DPS and parses Fire can Shock', () => {
      expect(parseModLine('Your Cold Damage can Ignite', 'Item', { game: 'poe1' })).toEqual([
        expect.objectContaining({ name: 'ColdCanIgnite', type: 'FLAG', value: true }),
      ]);
      expect(parseModLine('Your Fire Damage can Shock', 'Item', { game: 'poe1' })).toEqual([
        expect.objectContaining({ name: 'FireCanShock', type: 'FLAG', value: true }),
      ]);
      expect(parseModLine('Your Elemental Damage can Ignite', 'Item', { game: 'poe1' })).toEqual([
        expect.objectContaining({ name: 'FireCanIgnite', type: 'FLAG', value: true }),
        expect.objectContaining({ name: 'ColdCanIgnite', type: 'FLAG', value: true }),
        expect.objectContaining({ name: 'LightningCanIgnite', type: 'FLAG', value: true }),
      ]);
      expect(parseModLine('Your Physical Damage can Ignite', 'Item', { game: 'poe1' })).toEqual([
        expect.objectContaining({ name: 'PhysicalCanIgnite', type: 'FLAG', value: true }),
      ]);
      expect(
        parseModLine('Your Physical Damage can Ignite during Effect', 'Flask', { game: 'poe1' }),
      ).toEqual([
        expect.objectContaining({ name: 'PhysicalCanIgnite', type: 'FLAG', value: true }),
      ]);

      const coldNoIgnite = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          customMods: '100% chance to Ignite',
        }),
      ).offence;
      const coldCanIgnite = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          customMods: '100% chance to Ignite\nYour Cold Damage can Ignite',
        }),
      ).offence;
      expect(coldNoIgnite.igniteDps).toBe(0);
      expect(coldCanIgnite.igniteDps).toBeGreaterThan(0);

      const physNoIgnite = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_phys_spell',
          customMods: '100% chance to Ignite',
        }),
      ).offence;
      const physCanIgnite = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_phys_spell',
          customMods: '100% chance to Ignite\nYour Physical Damage can Ignite',
        }),
      ).offence;
      expect(physNoIgnite.igniteDps).toBe(0);
      expect(physCanIgnite.igniteDps).toBeGreaterThan(0);
    });

    it('protects Life with ES against Chaos hits while not on Low Life, and bypasses when Low Life', () => {
      const modLine = 'Chaos Damage taken does not bypass Energy Shield while not on Low Life';
      expect(parseModLine(modLine, 'Item (Body Armour)', { game: 'poe1' })).toEqual([
        expect.objectContaining({
          name: 'ChaosDamageDoesNotBypassES',
          type: 'FLAG',
          value: true,
          tags: [{ type: 'Condition', var: 'LowLife', neg: true }],
        }),
      ]);

      const baseMods = '+2000 to maximum Energy Shield\n+60% to Chaos Resistance';
      const baselineDef = calculateBuild(makeBaseBuild({ customMods: baseMods })).defence;
      const fullLifeDef = calculateBuild(
        makeBaseBuild({ customMods: `${baseMods}\n${modLine}` }),
      ).defence;
      const lowLifeDef = calculateBuild(
        makeBaseBuild({
          customMods: `${baseMods}\n${modLine}`,
          configOverrides: { conditionLowLife: true },
        }),
      ).defence;

      expect(fullLifeDef.maxChaosHitTaken!).toBeGreaterThan(baselineDef.maxChaosHitTaken! + 1500);
      expect(lowLifeDef.maxChaosHitTaken!).toBeLessThan(baselineDef.maxChaosHitTaken!);
    });

    it('stacks untyped hit-only Mana before Life with global and Elemental rates only for hits', () => {
      const baseMods = [
        '+2000 to maximum Mana',
        '10% of Damage is taken from Mana before Life',
        '15% of Elemental Damage is taken from Mana before Life',
      ].join('\n');
      const line = '50% of Damage from Hits is taken from Mana before Life';
      const base = calculateBuild(makeBaseBuild({ customMods: baseMods })).defence.mitigationBreakdown!;
      const hits = calculateBuild(makeBaseBuild({ customMods: `${baseMods}\n${line}` })).defence.mitigationBreakdown!;

      for (const type of ['Physical', 'Fire', 'Chaos']) {
        const before = base.byType.find((row) => row.damageType === type)!;
        const after = hits.byType.find((row) => row.damageType === type)!;
        expect(after.maxHitTaken, type).toBeGreaterThan(before.maxHitTaken);
        expect(after.dotEhp, type).toBe(before.dotEhp);
      }
      expect(hits.activeBuffers?.find((buffer) => buffer.id === 'mom')?.value).toContain('All 60% / Ele 75%');
    });

    it('applies conditional added Cold/Fire damage against Chilled/Frozen and Burning enemies', () => {
      const coldMod = 'Adds 50 to 100 Cold Damage against Chilled or Frozen Enemies';
      const fireMod = '50 to 100 added Fire Damage against Burning Enemies';

      const baseCold = calculateBuild(
        makeBaseBuild({ mainGemId: 'poe1_r3_phys_spell', customMods: coldMod }),
      ).offence;
      const chilledCold = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_phys_spell',
          customMods: coldMod,
          configOverrides: { enemyChilled: true },
        }),
      ).offence;
      const frozenCold = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_phys_spell',
          customMods: coldMod,
          configOverrides: { rawInputs: { conditionEnemyFrozen: true } },
        }),
      ).offence;
      expect(baseCold.damageByType.Cold.average).toBe(0);
      expect(chilledCold.damageByType.Cold.average).toBeCloseTo(75, 2);
      expect(frozenCold.damageByType.Cold.average).toBeCloseTo(75, 2);

      const baseFire = calculateBuild(
        makeBaseBuild({ mainGemId: 'poe1_r3_phys_spell', customMods: fireMod }),
      ).offence;
      const ignitedFire = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_phys_spell',
          customMods: fireMod,
          configOverrides: { rawInputs: { conditionEnemyIgnited: true } },
        }),
      ).offence;
      expect(baseFire.damageByType.Fire.average).toBe(0);
      expect(ignitedFire.damageByType.Fire.average).toBeCloseTo(75, 2);
    });

    it('parses Defend with 200% of Armour and activates Arcane Surge on Hit with Spells in live calc', () => {
      expect(
        parseModLine('20% chance to Defend with 200% of Armour', 'Item (Body Armour)', {
          game: 'poe1',
        }),
      ).toEqual([
        expect.objectContaining({
          name: 'DefendWithDoubleArmourChance',
          type: 'BASE',
          value: 20,
        }),
      ]);

      expect(
        parseModLine('Gain Arcane Surge on Hit with Spells', 'Item (Ring 1): Synth Ring [Implicit]', {
          game: 'poe1',
        }),
      ).toEqual([
        expect.objectContaining({
          name: 'ArcaneSurgeOnHit',
          type: 'FLAG',
          value: true,
          flags: ModFlag.Spell,
        }),
        expect.objectContaining({
          name: 'ArcaneSurgeOnSpellHit',
          type: 'FLAG',
          value: true,
          flags: ModFlag.Spell,
        }),
      ]);

      const baseRes = calculateBuild(makeBaseBuild({ mainGemId: 'poe1_r3_cold_spell' }));
      const ring: Item = {
        id: 'ring1',
        name: 'Synthesis Ring',
        baseName: 'Iron Ring',
        rarity: 'RARE',
        slotType: 'Ring 1',
        quality: 0,
        implicits: ['Gain Arcane Surge on Hit with Spells'],
        explicits: [],
        rawText: '',
      };
      const surgeRes = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          items: { ring1: ring },
          equipped: { 'Ring 1': 'ring1' },
        }),
      );
      const surgePlusCfg = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          items: { ring1: ring },
          equipped: { 'Ring 1': 'ring1' },
          configOverrides: { buffArcaneSurge: true },
        }),
      );

      // Arcane Surge grants +20% Cast Speed and +30% Mana Regen (no double-stack with buffArcaneSurge)
      expect(surgeRes.offence.speed / baseRes.offence.speed).toBeCloseTo(1.2, 2);
      expect(surgeRes.defence.manaRegen).toBeGreaterThan(baseRes.defence.manaRegen);
      expect(surgePlusCfg.offence.speed).toBeCloseTo(surgeRes.offence.speed, 4);

      // Pure Attack build (no hitting Spells) must NOT receive Arcane Surge from "on Hit with Spells"
      const atkBaseRes = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_bow_attack',
          customMods: '50% increased Damage while you have Arcane Surge',
        }),
      );
      const atkWithSpellSurgeRing = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_bow_attack',
          customMods: '50% increased Damage while you have Arcane Surge',
          items: { ring1: ring },
          equipped: { 'Ring 1': 'ring1' },
        }),
      );
      expect(atkWithSpellSurgeRing.defence.manaRegen).toBe(atkBaseRes.defence.manaRegen);
      expect(atkWithSpellSurgeRing.offence.hitDps).toBeCloseTo(atkBaseRes.offence.hitDps, 4);

      // Combining with Hierophant's unflagged ArcaneSurgeOnHit must NOT self-cancel on a hitting Spell
      const combinedWithHiero = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          customMods: 'Gain Arcane Surge when you or your Totems Hit an Enemy with a Spell',
          items: { ring1: ring },
          equipped: { 'Ring 1': 'ring1' },
        }),
      );
      expect(combinedWithHiero.offence.speed / baseRes.offence.speed).toBeCloseTo(1.2, 2);
      expect(combinedWithHiero.defence.manaRegen).toBeGreaterThan(baseRes.defence.manaRegen);

      // Pure-DoT non-hit Spells (e.g. Righteous Fire / Contagion) must NOT activate "on Hit with Spells"
      const dotBase = calculateBuild(makeBaseBuild({ mainGemId: 'poe1_r3_pure_dot_spell' }));
      const dotWithRing = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_pure_dot_spell',
          items: { ring1: ring },
          equipped: { 'Ring 1': 'ring1' },
        }),
      );
      expect(dotWithRing.defence.manaRegen).toBe(dotBase.defence.manaRegen);
    });

    it('gates Synthesis "<Stat> if Corrupted" strictly on the equipped item corrupted flag', () => {
      expect(
        parseModLine(
          '+10% to all Elemental Resistances if Corrupted',
          'Item (Ring 1): Synth Ring [Implicit]',
          { game: 'poe1' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'FireResist',
          type: 'BASE',
          value: 10,
          tags: [{ type: 'ItemCondition', itemSlot: '{SlotName}', corruptedCond: true }],
        }),
        expect.objectContaining({
          name: 'ColdResist',
          type: 'BASE',
          value: 10,
          tags: [{ type: 'ItemCondition', itemSlot: '{SlotName}', corruptedCond: true }],
        }),
        expect.objectContaining({
          name: 'LightningResist',
          type: 'BASE',
          value: 10,
          tags: [{ type: 'ItemCondition', itemSlot: '{SlotName}', corruptedCond: true }],
        }),
      ]);

      expect(
        parseModLine('18% increased Damage if Corrupted', 'Item (Ring 1): Synth Ring [Implicit]', {
          game: 'poe1',
        }),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 18,
          tags: [{ type: 'ItemCondition', itemSlot: '{SlotName}', corruptedCond: true }],
        }),
      ]);

      const mkRing = (corrupted: boolean): Item => ({
        id: 'ring1',
        name: 'Synthesis Ring',
        baseName: 'Iron Ring',
        rarity: 'RARE',
        slotType: 'Ring 1',
        quality: 0,
        corrupted,
        implicits: [
          '+10% to all Elemental Resistances if Corrupted',
          '18% increased Damage if Corrupted',
        ],
        explicits: [],
        rawText: '',
      });

      const baseRes = calculateBuild(makeBaseBuild({ mainGemId: 'poe1_r3_cold_spell' }));
      const uncorruptedRes = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          items: { ring1: mkRing(false) },
          equipped: { 'Ring 1': 'ring1' },
        }),
      );
      const corruptedRes = calculateBuild(
        makeBaseBuild({
          mainGemId: 'poe1_r3_cold_spell',
          items: { ring1: mkRing(true) },
          equipped: { 'Ring 1': 'ring1' },
        }),
      );

      expect(uncorruptedRes.defence.fireResist).toBe(baseRes.defence.fireResist);
      expect(uncorruptedRes.defence.coldResist).toBe(baseRes.defence.coldResist);
      expect(uncorruptedRes.defence.lightningResist).toBe(baseRes.defence.lightningResist);
      expect(uncorruptedRes.offence.averageHit).toBeCloseTo(baseRes.offence.averageHit, 4);

      expect(corruptedRes.defence.fireResist).toBe(baseRes.defence.fireResist + 10);
      expect(corruptedRes.defence.coldResist).toBe(baseRes.defence.coldResist + 10);
      expect(corruptedRes.defence.lightningResist).toBe(baseRes.defence.lightningResist + 10);
      expect(corruptedRes.offence.averageHit / baseRes.offence.averageHit).toBeCloseTo(1.18, 3);
    });

    it('parses Socketed Abyss Jewels effect and scales live Abyssal Socket jewel stats', () => {
      expect(
        parseModLine(
          '25% increased Effect of Socketed Abyss Jewels',
          'Item (Belt): Synth Belt [Implicit]',
          { game: 'poe1' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'SocketedAbyssJewelEffect',
          type: 'INC',
          value: 25,
        }),
      ]);

      const jewel: Item = {
        id: 'aj1',
        name: 'Synthetic Eye',
        baseName: 'Hypnotic Eye Jewel',
        rarity: 'RARE',
        slotType: 'Any',
        quality: 0,
        implicits: [],
        explicits: ['+40 to maximum Life'],
        rawText: '',
      };
      const plainBelt: Item = {
        id: 'belt1',
        name: 'Plain Stygian',
        baseName: 'Stygian Vise',
        rarity: 'RARE',
        slotType: 'Belt',
        quality: 0,
        implicits: ['Has 1 Abyssal Socket'],
        explicits: [],
        rawText: '',
      };
      const synthBelt: Item = {
        ...plainBelt,
        implicits: ['Has 1 Abyssal Socket', '25% increased Effect of Socketed Abyss Jewels'],
      };

      const plainLife = calculateBuild(
        makeBaseBuild({
          items: { belt1: plainBelt, aj1: jewel },
          equipped: { Belt: 'belt1', 'Belt Abyssal Socket 1': 'aj1' } as Build['equipped'],
        }),
      ).defence.life;
      const scaledLife = calculateBuild(
        makeBaseBuild({
          items: { belt1: synthBelt, aj1: jewel },
          equipped: { Belt: 'belt1', 'Belt Abyssal Socket 1': 'aj1' } as Build['equipped'],
        }),
      ).defence.life;

      expect(scaledLife - plainLife).toBe(10);
    });
  });

  describe('4. Zero Cross-Contamination to PoE 2', () => {
    it.each([
      'Determination has 35% increased Aura Effect',
      'Bone Offering has 35% increased Effect',
      'Arrows Chain +1 times',
      'While a Pinnacle Atlas Boss is in your Presence, Determination has 35% increased Aura Effect',
      'Intimidate Enemies for 4 seconds on Hit',
      'Unnerve Enemies for 4 seconds on Hit',
      'Your Cold Damage can Ignite',
      'Your Fire Damage can Shock',
      'Chaos Damage taken does not bypass Energy Shield while not on Low Life',
      'Adds 20 to 40 Cold Damage against Chilled or Frozen Enemies',
      '+10% to all Elemental Resistances if Corrupted',
      '25% increased Effect of Socketed Abyss Jewels',
    ])('does NOT activate PoE 1 rule for "%s" when game === "poe2"', (line) => {
      const prov = parseModLineWithProvenance(line, 'Item', { game: 'poe2' });
      expect(prov.layer).not.toBe('handwritten-poe1');
      expect(prov.mods).toEqual([]);
    });

    it('preserves native PoE 2 rules untouched for shared phrasings', () => {
      const blockIntim = parseModLineWithProvenance('Permanently Intimidate Enemies on Block', 'Item', {
        game: 'poe2',
      });
      expect(blockIntim.layer).toBe('handwritten-poe2');
      expect(blockIntim.mods).toEqual([
        expect.objectContaining({ name: 'IntimidateOnBlock', type: 'FLAG', value: true }),
      ]);

      const surgeSpell = parseModLineWithProvenance('Gain Arcane Surge on Hit with Spells', 'Item', {
        game: 'poe2',
      });
      expect(surgeSpell.layer).toBe('handwritten-poe2');
      expect(surgeSpell.mods).toEqual([
        expect.objectContaining({ name: 'ArcaneSurgeOnHitChance', type: 'BASE', value: 100 }),
      ]);
    });
  });
});

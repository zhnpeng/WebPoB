import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type GemDefinition } from '@webpob/core';
import { normalizeStatLineToEn } from '@webpob/i18n';
import {
  gemMatchesFilterKey,
  normalizeGemFilterTokens,
  parseSocketedGemBonuses,
  resolveSupportGemLevelBonus,
} from '../gemBonus.js';
import { parseModLine, parseModLines } from '../modParser.js';
import { POE2_EXTRA_MOD_RULES } from './modParserPoe2.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(currentDir, '../../../..');
const poe2TreePath = path.join(rootDir, 'apps/web/public/data/poe2-tree-0_5.json');

interface CompactTreeNode {
  id: number;
  en: string;
  k: string;
  st?: string[];
}

describe('PoE 2 ModParser Expansion (modParserPoe2)', () => {
  it.each([
    ['Companions in your Presence have +12% to all Elemental Resistances', 'CompanionElementalResist', 12],
    ['Companions in your Presence have -20% to Chaos Resistance', 'CompanionChaosResist', -20],
  ])('preserves the sign and Presence scope of %s', (line, name, value) => {
    expect(parseModLine(line, 'Companion test', { game: 'poe2' })).toEqual([
      expect.objectContaining({ name, type: 'BASE', value, tags: [{ type: 'Condition', var: 'MinionInPresence' }] }),
    ]);
  });

  it('keeps separate gain-as modifiers for each element and averages a random element', () => {
    const parse = (line: string) => parseModLine(line, 'Elemental test', { game: 'poe2' });
    const elements = ['Fire', 'Cold', 'Lightning'];
    expect(parse('Gain 5.5% of Damage as Extra Damage of all Elements')).toEqual(elements.map(element =>
      expect.objectContaining({ name: `DamageGainAs${element}`, type: 'BASE', value: 5.5 })));
    expect(parse('Companions in your Presence Gain 20% of Damage as Extra Damage of a random Element')).toEqual(elements.map(element =>
      expect.objectContaining({ name: `CompanionGainAs${element}`, type: 'BASE', value: 20 / 3,
        tags: [{ type: 'Condition', var: 'MinionInPresence' }] })));
  });

  it.each([
    ['Gain Finality for 1 second per Combo expended when using Skills', 'CanGainFinality'],
    ['Gain 10 Guard for 2.5 seconds per Combo expended when using Skills', 'CanGainGuardOnCombo'],
    ['If you would gain a Charge, Allies in your Presence gain that Charge instead', 'Conduit'],
    ['If you would gain a Power Charge, Allies in your Presence gain that Charge instead', 'Conduit'],
    ['If you would gain a Frenzy Charge, Allies in your Presence gain that Charge instead', 'Conduit'],
    ['If you would gain an Endurance Charge, Allies in your Presence gain that Charge instead', 'Conduit'],
  ])('parses the semantic flag for %s', (line, name) => {
    expect(parseModLine(line, 'Squire test', { game: 'poe2' })).toEqual([
      expect.objectContaining({ name, type: 'FLAG', value: true }),
    ]);
  });

  it.each([
    ['若你可以获得耐力球，则在场的友军直接获得相应的耐力球', 'If you would gain an Endurance Charge, Allies in your Presence gain that Charge instead'],
    ['若你可以获得暴击球，则在场的友军直接获得相应的暴击球', 'If you would gain a Power Charge, Allies in your Presence gain that Charge instead'],
    ['若你可以获得狂怒球，则在场的友军直接获得相应的狂怒球', 'If you would gain a Frenzy Charge, Allies in your Presence gain that Charge instead'],
    ['若你可以获得能量球，则在场的友军直接获得相应的能量球', 'If you would gain a Charge, Allies in your Presence gain that Charge instead'],
  ])('normalizes and parses localized charge sharing: %s', (zhLine, expectedEn) => {
    const normalized = normalizeStatLineToEn(zhLine, 'poe2');
    expect(normalized).toBe(expectedEn);
    expect(parseModLine(normalized, 'Squire Conduit ZH', { game: 'poe2' })).toEqual([
      expect.objectContaining({ name: 'Conduit', type: 'FLAG', value: true }),
    ]);
  });

  it.each([15, 30])('keeps %i%% of a blocked hit as damage taken exactly once', value => {
    const source = 'Tree: Turtle Charm';
    expect(parseModLine(`You take ${value}% of damage from Blocked Hits`, source, { game: 'poe2' }))
      .toEqual([expect.objectContaining({ name: 'BlockEffect', type: 'BASE', value, source })]);
  });

  it('exports at least 150 PoE 2 modifier rules', () => {
    expect(POE2_EXTRA_MOD_RULES.length).toBeGreaterThanOrEqual(150);
  });

  it.each([
    ['All Attack Damage Converted to Chaos Damage', 100, ModFlag.Attack],
    ['100% of Non-Chaos Attack Damage Converted to Chaos Damage', 100, ModFlag.Attack],
    ['25% of Non-Chaos Damage Converted to Chaos Damage', 25, 0],
  ])('expands %s into source-specific damage conversions', (line, value, flags) => {
    expect(parseModLine(line, 'Conversion', { game: 'poe2' })).toEqual(
      ['Physical', 'Lightning', 'Cold', 'Fire'].map(type =>
        expect.objectContaining({ name: `${type}DamageConvertToChaos`, type: 'BASE', value, flags })),
    );
  });

  it.each([
    ['+12% chance to inflict Elemental Ailments', 'BASE', 12],
    ['40% increased chance to inflict Elemental Ailments', 'INC', 40],
    ['20% reduced chance to inflict Elemental Ailments', 'INC', -20],
  ])('parses %s for Ignite, Freeze, and Shock', (line, type, value) => {
    expect(parseModLine(line, 'Ailments', { game: 'poe2' })).toEqual(
      ['IgniteChance', 'FreezeChance', 'ShockChance'].map(name => expect.objectContaining({ name, type, value })),
    );
  });

  it('parses Sacred Flame and unconditional lowest-resistance lines with Presence gating', () => {
    expect(
      parseModLine(
        'Enemies in your Presence Resist Elemental Damage based on their Lowest Resistance',
        'Sacred Flame',
        { game: 'poe2' },
      ),
    ).toEqual([
      expect.objectContaining({
        name: 'EnemyResistLowestElement',
        type: 'FLAG',
        value: true,
        tags: [{ type: 'Condition', var: 'EnemyInPresence' }],
      }),
    ]);
    expect(
      parseModLine(
        'Enemy Elemental Resistances are equal to their lowest Elemental Resistance',
        'Sacred Flame',
        { game: 'poe2' },
      ),
    ).toEqual([
      expect.objectContaining({ name: 'EnemyResistLowestElement', type: 'FLAG', value: true }),
    ]);
    expect(
      parseModLine(
        'Enemy Elemental Resistances are equal to their lowest Elemental Resistance',
        'Sacred Flame',
        { game: 'poe2' },
      )[0]?.tags,
    ).toBeUndefined();
  });

  describe('P0 PoE 2 Keystones', () => {
    it('parses Chaos Inoculation (PoE 2 two-line wording)', () => {
      const mods = parseModLines(
        ['Maximum Life is 1', 'Immune to Chaos Damage and Bleeding'],
        'Keystone: Chaos Inoculation',
        { game: 'poe2' },
      );
      expect(mods).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'Life', type: 'OVERRIDE', value: 1 }),
          expect.objectContaining({ name: 'ChaosImmune', type: 'FLAG', value: true }),
          expect.objectContaining({ name: 'BleedImmune', type: 'FLAG', value: true }),
        ]),
      );
    });

    it('parses Blood Magic (PoE 2 wording)', () => {
      const mods = parseModLines(
        ['You have no Mana', 'Skill Mana Costs Converted to Life Costs'],
        'Keystone: Blood Magic',
        { game: 'poe2' },
      );
      expect(mods).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'Mana', type: 'OVERRIDE', value: 0 }),
          expect.objectContaining({ name: 'BloodMagic', type: 'FLAG', value: true }),
          expect.objectContaining({ name: 'ManaCostConvertToLife', type: 'BASE', value: 100 }),
        ]),
      );
    });

    it('parses Mind Over Matter (PoE 2 wording)', () => {
      const mods = parseModLines(
        ['All Damage is taken from Mana before Life', '50% less Mana Recovery Rate'],
        'Keystone: Mind Over Matter',
        { game: 'poe2' },
      );
      expect(mods).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'DamageTakenFromManaBeforeLife', type: 'BASE', value: 100 }),
          expect.objectContaining({ name: 'ManaRecoveryRate', type: 'MORE', value: -50 }),
        ]),
      );
    });

    it('parses Eldritch Battery (PoE 2 ES -> Mana conversion)', () => {
      const mods = parseModLines(
        ['Convert 100% of maximum Energy Shield to maximum Mana', 'Mana Costs are Doubled'],
        'Keystone: Eldritch Battery',
        { game: 'poe2' },
      );
      expect(mods).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'Poe2EldritchBattery', type: 'FLAG', value: true }),
          expect.objectContaining({ name: 'EsConvertToMana', type: 'BASE', value: 100 }),
          expect.objectContaining({ name: 'ManaCost', type: 'MORE', value: 100 }),
        ]),
      );
    });

    it('parses Resolute Technique (PoE 2 wording)', () => {
      const mods = parseModLines(
        ['Accuracy Rating is Doubled', 'Never deal Critical Hits'],
        'Keystone: Resolute Technique',
        { game: 'poe2' },
      );
      expect(mods).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'Accuracy', type: 'MORE', value: 100 }),
          expect.objectContaining({ name: 'NeverCrit', type: 'FLAG', value: true }),
        ]),
      );
    });

    it('parses Pain Attunement (PoE 2 Critical Damage Bonus)', () => {
      const mods = parseModLines(
        [
          '30% less Critical Damage Bonus when on Full Life',
          '30% more Critical Damage Bonus when on Low Life',
        ],
        'Keystone: Pain Attunement',
        { game: 'poe2' },
      );
      expect(mods).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'CritDamageBonusLowLifeMore', type: 'BASE', value: 30 }),
          expect.objectContaining({ name: 'PainAttunement', type: 'FLAG', value: true }),
          expect.objectContaining({ name: 'CritDamageBonusFullLifeMore', type: 'BASE', value: -30 }),
        ]),
      );
    });

    it('parses Avatar of Fire (75% global Damage Converted to Fire Damage)', () => {
      const mods = parseModLines(
        ['75% of Damage Converted to Fire Damage', 'Deal no Non-Fire Damage'],
        'Keystone: Avatar of Fire',
        { game: 'poe2' },
      );
      expect(mods).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'PhysicalDamageConvertToFire', type: 'BASE', value: 75 }),
          expect.objectContaining({ name: 'ColdDamageConvertToFire', type: 'BASE', value: 75 }),
          expect.objectContaining({ name: 'LightningDamageConvertToFire', type: 'BASE', value: 75 }),
          expect.objectContaining({ name: 'ChaosDamageConvertToFire', type: 'BASE', value: 75 }),
          expect.objectContaining({ name: 'DealNoNonFire', type: 'FLAG', value: true }),
        ]),
      );
    });

    it('parses Zealot\'s Oath, Giant\'s Blood, Acrobatics, Eternal Youth, Whispers of Doom, and Ancestral Bond', () => {
      expect(
        parseModLine('Excess Life Recovery from Regeneration is applied to Energy Shield', 'ks', { game: 'poe2' }),
      ).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'ZealotsOath', type: 'FLAG', value: true })]));

      expect(
        parseModLine('You can wield Two-Handed Axes, Maces and Swords in one hand', 'ks', { game: 'poe2' }),
      ).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'GiantsBlood', type: 'FLAG', value: true })]));

      expect(parseModLine('Acrobatics', 'ks', { game: 'poe2' })).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: 'Acrobatics', type: 'FLAG', value: true })]),
      );

      expect(parseModLine('Life Recharges instead of Energy Shield', 'ks', { game: 'poe2' })).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: 'EternalYouth', type: 'FLAG', value: true })]),
      );

      expect(parseModLine('You can apply an additional Curse', 'ks', { game: 'poe2' })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'WhispersOfDoom', type: 'FLAG', value: true }),
          expect.objectContaining({ name: 'EnemyCurseLimit', type: 'BASE', value: 1 }),
        ]),
      );

      expect(parseModLine('Your Totem Limit is doubled', 'ks', { game: 'poe2' })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'AncestralBond', type: 'FLAG', value: true }),
        ]),
      );
    });
  });

  describe('P0 PoE 2 Notables, Crit, Speed, Attributes & Defences', () => {
    it('parses Spectral Ward ("Item Evasion" wording)', () => {
      const mods = parseModLine(
        '+1 to Maximum Energy Shield per 12 Item Evasion on Equipped Body Armour',
        'Notable: Spectral Ward',
        { game: 'poe2' },
      );
      expect(mods).toHaveLength(1);
      expect(mods[0]?.name).toBe('EsPerBodyEvasion');
      expect(mods[0]?.type).toBe('BASE');
      expect(mods[0]?.value).toBeCloseTo(1 / 12, 6);
    });

    it('parses Skill Speed (Attack + Cast Speed)', () => {
      const mods = parseModLine('12% increased Skill Speed', 'item', { game: 'poe2' });
      expect(mods).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'Speed', type: 'INC', value: 12, flags: ModFlag.Attack }),
          expect.objectContaining({ name: 'Speed', type: 'INC', value: 12, flags: ModFlag.Spell }),
        ]),
      );
    });

    it('parses PoE 2 Crit Damage Bonus and Crit Hit Chance wordings', () => {
      expect(parseModLine('27% increased Critical Spell Damage Bonus', 'jewel', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'CritDamageBonusInc', type: 'INC', value: 27, flags: ModFlag.Spell }),
      ]);
      expect(parseModLine('34% increased Critical Damage Bonus for Attack Damage', 'jewel', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'CritDamageBonusInc', type: 'INC', value: 34, flags: ModFlag.Attack }),
      ]);
      expect(parseModLine('25% increased Critical Hit Chance for Attacks', 'jewel', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'CritChance', type: 'INC', value: 25, flags: ModFlag.Attack }),
      ]);
      expect(parseModLine('Attacks have +1% to Critical Hit Chance', 'notable', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'CritChance', type: 'BASE', value: 1, flags: ModFlag.Attack }),
      ]);
      expect(parseModLine('Base Critical Hit Chance for Spells is 15%', 'ascendancy', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'SpellBaseCritOverride', type: 'BASE', value: 15, flags: ModFlag.Spell }),
      ]);
      expect(parseModLine('20% reduced Critical Hit Chance', 'notable', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'CritChance', type: 'INC', value: -20 }),
      ]);
    });

    it('parses % increased Attributes, Spirit, Deflection, Block, Armour-to-Ele, and Skill Levels', () => {
      expect(parseModLine('4% increased Strength', 'asc', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Str', type: 'INC', value: 4 }),
      ]);
      expect(parseModLine('5% increased Dexterity', 'notable', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Dex', type: 'INC', value: 5 }),
      ]);
      expect(parseModLine('6% increased Intelligence', 'notable', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Int', type: 'INC', value: 6 }),
      ]);
      expect(parseModLine('8% increased all Attributes', 'item', { game: 'poe2' })).toHaveLength(3);
      expect(parseModLine('18% increased Spirit', 'item', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Spirit', type: 'INC', value: 18 }),
      ]);
      expect(parseModLine('Gain Deflection Rating equal to 8% of Evasion Rating', 'node', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'DeflectionPerEvasionPct', type: 'BASE', value: 8 }),
      ]);
      expect(parseModLine('+15% of Armour also applies to Elemental Damage', 'node', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'ArmourAppliesToElementalPct', type: 'BASE', value: 15 }),
      ]);
      expect(parseModLine('10% increased Block chance', 'node', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'BlockChance', type: 'INC', value: 10 }),
      ]);
      expect(parseModLine('Aura Skills have 19% increased Magnitudes', 'item', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'AuraEffect', type: 'INC', value: 19 }),
        expect.objectContaining({ name: 'AuraMagnitude', type: 'INC', value: 19 }),
      ]);
      expect(parseModLine('+3 to Level of all Earthshatter Skills', 'jewel', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'GemLevel:earthshatter', type: 'BASE', value: 3 }),
      ]);
      expect(parseModLine('+1 to Level of all Nova Skill Gems', 'item', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'GemLevel:nova', type: 'BASE', value: 1 }),
      ]);
    });
  });

  describe('PoE 2 Passive Tree & Keystone Coverage Targets (poe2-tree-0_5.json)', () => {
    it('achieves >= 60% line coverage on PoE 2 passive tree (excluding +5 to any Attribute) and >= 55% Keystone coverage', () => {
      const raw = JSON.parse(fs.readFileSync(poe2TreePath, 'utf-8')) as {
        nodes: Record<string, CompactTreeNode>;
      };
      const nodes = Object.values(raw.nodes);

      let totalExclAnyAttr = 0;
      let parsedExclAnyAttr = 0;
      let ksTotalLines = 0;
      let ksParsedLines = 0;
      let ksFullNodes = 0;
      let ksCount = 0;

      for (const node of nodes) {
        const lines = (node.st ?? [])
          .flatMap((s) => s.split(/\r?\n/))
          .map((s) => s.trim())
          .filter(Boolean);

        if (node.k === 'K') {
          ksCount++;
          let okInNode = 0;
          for (const line of lines) {
            ksTotalLines++;
            if (parseModLine(line, `Keystone:${node.en}`, { game: 'poe2' }).length > 0) {
              ksParsedLines++;
              okInNode++;
            }
          }
          if (lines.length > 0 && okInNode === lines.length) {
            ksFullNodes++;
          }
        }

        for (const line of lines) {
          if (/^\+\d+ to any Attribute$/i.test(line)) continue;
          totalExclAnyAttr++;
          if (parseModLine(line, `Node:${node.id}`, { game: 'poe2' }).length > 0) {
            parsedExclAnyAttr++;
          }
        }
      }

      const treeCoveragePct = (parsedExclAnyAttr / totalExclAnyAttr) * 100;
      const ksLineCoveragePct = (ksParsedLines / ksTotalLines) * 100;
      const ksNodeCoveragePct = (ksFullNodes / ksCount) * 100;

      expect(treeCoveragePct).toBeGreaterThanOrEqual(60);
      expect(ksLineCoveragePct).toBeGreaterThanOrEqual(55);
      expect(ksNodeCoveragePct).toBeGreaterThanOrEqual(55);
    });
  });

  describe('Wave 4J PoE 2 mechanics rules', () => {
    it('unifies BleedingMagnitude, parses Low Tolerance magnitude & Critical Hits Poison', () => {
      const bleed = parseModLine('20% increased Magnitude of Bleeding you inflict', 'Tree', { game: 'poe2' });
      expect(bleed).toEqual([
        expect.objectContaining({ name: 'BleedingMagnitude', type: 'INC', value: 20 }),
      ]);

      const lowTol = parseModLine(
        '60% increased Magnitude of Poison you inflict on targets that are not Poisoned',
        'Tree: Low Tolerance',
        { game: 'poe2' },
      );
      expect(lowTol).toEqual([
        expect.objectContaining({
          name: 'AilmentMagnitude', type: 'INC', value: 60, keywordFlags: KeywordFlag.Poison,
          tags: [{ type: 'ActorCondition', actor: 'enemy', var: 'Poisoned', neg: true }],
        }),
      ]);

      const atsak = parseModLine('Critical Hits Poison the enemy', "Item: Atsak's Sight", { game: 'poe2' });
      expect(atsak).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'CritPoisonChance', type: 'BASE', value: 100 }),
          expect.objectContaining({
            name: 'PoisonChance',
            type: 'OVERRIDE',
            value: 100,
            tags: [{ type: 'Condition', var: 'CriticalStrike' }],
          }),
        ]),
      );
    });

    it('parses Random Element gain, Turning of the Seasons exposure, Reality Rending, and Dance with Death', () => {
      const turning = parseModLines(
        [
          'Enemies in your Presence have Exposure',
          'Gain 10% of Damage as Extra Damage of a random Element',
        ],
        'Tree: Turning of the Seasons',
        { game: 'poe2' },
      );
      expect(turning.filter((m) => m.target === 'enemy' && m.name.endsWith('Exposure'))).toHaveLength(3);
      expect(turning.find((m) => m.name === 'DamageGainAsFire')?.value).toBeCloseTo(10 / 3, 4);
      expect(turning.find((m) => m.name === 'DamageGainAsCold')?.value).toBeCloseTo(10 / 3, 4);
      expect(turning.find((m) => m.name === 'DamageGainAsLightning')?.value).toBeCloseTo(10 / 3, 4);

      const hiddenForms = parseModLine(
        'Gain 8% of Damage as Extra Damage of a random Element while Shapeshifted',
        'Tree: Hidden Forms',
        { game: 'poe2' },
      );
      expect(hiddenForms).toHaveLength(3);
      expect(hiddenForms[0]?.tags).toEqual([{ type: 'Condition', var: 'Shapeshifted' }]);

      const reality = parseModLines(
        [
          '23% chance to Gain 25% of Damage with Hits as Extra Chaos Damage',
          '13% chance to Gain 50% of Damage with Hits as Extra Chaos Damage',
          '7% chance to Gain 100% of Damage with Hits as Extra Chaos Damage',
        ],
        'Tree: Reality Rending',
        { game: 'poe2' },
      );
      const totalExpectedChaos = reality.reduce((s, m) => s + Number(m.value), 0);
      expect(totalExpectedChaos).toBeCloseTo(19.25, 4);

      const dwdJoined = parseModLine(
        '25% more Skill Speed while Off Hand is empty and you have a One-Handed Martial Weapon equipped in your Main Hand',
        'Tree: Dance with Death',
        { game: 'poe2' },
      );
      expect(dwdJoined).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'DanceWithDeath', type: 'FLAG', value: true }),
          expect.objectContaining({ name: 'DanceWithDeathSkillSpeedMore', type: 'BASE', value: 25 }),
        ]),
      );
    });

    it('parses Power Charge Recently crit multi, HitsInvertEleResChance, GrenadeActivateTwice, Point Blank, Lucky Hits, Skullcrusher, Greatest Defence, Warcry Empower, Leopold, Spear 3m & Bonded', () => {
      const pcCrit = parseModLine(
        "20% increased Critical Damage Bonus if you've consumed a Power Charge Recently",
        'Tree',
        { game: 'poe2' },
      );
      expect(pcCrit).toEqual([
        expect.objectContaining({
          name: 'CritDamageBonusInc',
          type: 'INC',
          value: 20,
          tags: [{ type: 'Condition', var: 'ConsumedPowerChargeRecently' }],
        }),
      ]);

      expect(
        parseModLine(
          'Hits have 15% chance to treat Enemy Monster Elemental Resistance values as inverted',
          'Tree: Dimensional Weakspot',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({ name: 'HitsInvertEleResChance', type: 'BASE', value: 15 }),
      ]);

      expect(parseModLine('Grenades have 15% chance to activate a second time', 'Tree', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'GrenadeActivateTwice', type: 'BASE', value: 15 }),
      ]);

      expect(
        parseModLine(
          'Projectiles deal 20% more Hit damage to targets in the first 3.5 metres of their movement, scaling down with distance travelled to reach 0% after 7 metres',
          'Tree: Point Blank',
          { game: 'poe2' },
        ),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'PointBlank', type: 'FLAG', value: true }),
          expect.objectContaining({
            name: 'Damage',
            type: 'MORE',
            value: 20,
            tags: [{ type: 'Condition', var: 'DistanceRamp:35:1,70:0' }],
          }),
        ]),
      );

      expect(parseModLine('15% more Maximum Lightning Damage', 'Tree: Wild Storm', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'LightningMaxDamage', type: 'MORE', value: 15 }),
      ]);

      expect(parseModLine('10% chance for Lightning Damage with Hits to be Lucky', 'Jewel', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'LightningLuckyHitsChance', type: 'BASE', value: 10 }),
      ]);

      expect(parseModLine('20% more Damage against Heavy Stunned Enemies with Maces', 'Tree', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'MORE',
          value: 20,
          flags: ModFlag.Mace,
          tags: [{ type: 'Condition', var: 'EnemyHeavyStunned' }],
        }),
      ]);

      expect(
        parseModLine(
          '4% increased Attack Damage per 75 Item Armour and Evasion Rating on Equipped Shield',
          'Tree: Greatest Defence',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 4,
          flags: ModFlag.Attack,
          tags: [{ type: 'PerStat', stat: 'ShieldArmourAndEvasion', div: 75 }],
        }),
      ]);

      expect(parseModLine('Warcries Empower an additional Attack', 'Tree', { game: 'poe2' })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'WarcryExtraEmpowers', type: 'BASE', value: 1 }),
        ]),
      );

      expect(
        parseModLine(
          'Elemental Penetration can Penetrate Elemental Resistances down to -50%',
          "Item: Leopold's Applause",
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({ name: 'ElementalPenetrationMinimum', type: 'OVERRIDE', value: -50 }),
      ]);

      expect(
        parseModLine(
          '40% increased Projectile Damage with Spears while there are no Enemies within 3m',
          'Tree',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 40,
          flags: ModFlag.Attack | ModFlag.Projectile,
          tags: [{ type: 'Condition', var: 'EnemyDistanceGt:30' }],
        }),
      ]);

      // Bonded gating via allowBonded
      expect(parseModLine('Bonded: 40% increased effect of Fully Broken Armour', 'Rune', { game: 'poe2' })).toEqual([]);
      expect(
        parseModLine('Bonded: 40% increased effect of Fully Broken Armour', 'Rune', { game: 'poe2',
          allowBonded: true,
        }),
      ).toEqual([
        expect.objectContaining({ name: 'FullyBrokenArmourEffect', type: 'INC', value: 40 }),
      ]);
    });

    it('parses Wave 4M PoE 2 mechanics (Lay Siege, Empowered/Ancestral, Grenade/Plant/Hazard, Ailments, Unarmed, Notables, Arcane Surge, PoisonStacksMax & GemLevel)', () => {
      // S8.1: Lay Siege / Offensive Stance
      expect(parseModLine('1% increased Damage per 1% Chance to Block', 'Tree: Lay Siege', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 1,
          tags: [{ type: 'PerStat', stat: 'BlockChance', div: 1 }],
        }),
      ]);

      // S8.2: Empowered Attacks & Ancestrally Boosted Attacks (never leak as unconditional Damage INC!)
      expect(parseModLine('Empowered Attacks deal 16% increased Damage', 'Tree', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'EmpoweredIncrease',
          type: 'INC',
          value: 16,
          flags: ModFlag.Attack,
          tags: [{ type: 'Condition', var: 'Empowered' }],
        }),
      ]);
      expect(parseModLine('Ancestrally Boosted Attacks deal 30% increased Damage', 'Tree: Guided Hand', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'AncestralBoostIncrease',
          type: 'INC',
          value: 30,
          flags: ModFlag.Attack,
        }),
      ]);
      expect(
        parseModLine(
          'Empowered Attacks Gain 15% of Physical Damage as Extra Fire damage',
          'Tree: Cremating Cries',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'PhysicalDamageGainAsFire',
          type: 'BASE',
          value: 15,
          tags: [{ type: 'Condition', var: 'EmpoweredAttack' }],
        }),
      ]);
      expect(
        parseModLine('Empowered Attacks Gain 16% of Damage as Extra Cold Damage', 'Tree: Hail', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'DamageGainAsCold',
          type: 'BASE',
          value: 16,
          tags: [{ type: 'Condition', var: 'EmpoweredAttack' }],
        }),
      ]);

      // S8.3 & S8.4 & Hazard: SkillType-tagged Grenade / Plant / Hazard Damage
      expect(parseModLine('12% increased Grenade Damage', 'Tree', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 12,
          tags: [{ type: 'SkillType', skillType: 'Grenade' }],
        }),
      ]);
      expect(parseModLine('80% reduced Grenade Damage', 'Tree: Utility Ordnance', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: -80,
          tags: [{ type: 'SkillType', skillType: 'Grenade' }],
        }),
      ]);
      expect(parseModLine('12% increased Damage with Plant Skills', 'Tree', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 12,
          tags: [{ type: 'SkillType', skillType: 'Plant' }],
        }),
      ]);
      expect(parseModLine('40% increased Hazard Damage', 'Tree: Delayed Danger', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 40,
          tags: [{ type: 'SkillType', skillType: 'Hazard' }],
        }),
      ]);

      // S8.6: Harness the Elements, Exploit, Vile Wounds, Wasting, Agonising Calamity
      expect(
        parseModLine('20% increased Damage for each type of Elemental Ailment on Enemy', 'Tree: Harness the Elements', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 20,
          tags: [{ type: 'Multiplier', var: 'EnemyElementalAilmentCount' }],
        }),
      ]);
      expect(
        parseModLine('24% increased Damage with Hits against Enemies affected by Elemental Ailments', 'Tree: Exploit', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 24,
          tags: [{ type: 'Condition', var: 'EnemyAffectedByElementalAilment' }],
        }),
      ]);
      expect(
        parseModLine('33% increased Damage with Hits against Enemies affected by Ailments', 'Tree: Vile Wounds', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 33,
          tags: [{ type: 'Condition', var: 'EnemyAffectedByAilment' }],
        }),
      ]);
      expect(
        parseModLine('40% increased Physical Damage while affected by Herald of Blood', 'Tree: Agonising Calamity', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'PhysicalDamage',
          type: 'INC',
          value: 40,
          tags: [{ type: 'Condition', var: 'AffectedByHeraldOfBlood' }],
        }),
      ]);

      // S8.7: Unarmed Damage, Unarmed Attack Speed & Flurry
      expect(parseModLine('14% increased Damage with Unarmed Attacks', 'Tree', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 14,
          flags: ModFlag.Attack,
          tags: [{ type: 'Condition', var: 'Unarmed' }],
        }),
      ]);
      expect(parseModLine('25% reduced Damage with Unarmed Attacks', 'Tree: Flurry', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: -25,
          flags: ModFlag.Attack,
          tags: [{ type: 'Condition', var: 'Unarmed' }],
        }),
      ]);
      expect(parseModLine('20% increased Unarmed Attack Speed', 'Tree: Flurry', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Speed',
          type: 'INC',
          value: 20,
          flags: ModFlag.Attack,
          tags: [{ type: 'Condition', var: 'Unarmed' }],
        }),
      ]);

      // S8.9: High-frequency PoE 2 notables/smalls
      expect(
        parseModLine("15% increased Damage if you've dealt a Critical Hit in the past 8 seconds", 'Tree: Deadly Force', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 15,
          tags: [{ type: 'Condition', var: 'CritInPast8Sec' }],
        }),
      ]);
      expect(
        parseModLine('15% increased Critical Hit Chance against enemies with Exposure', 'Tree: Exposed to the Storm', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'CritChance',
          type: 'INC',
          value: 15,
          tags: [{ type: 'Condition', var: 'EnemyExposure' }],
        }),
      ]);
      expect(parseModLine('15% increased Attack Speed while not on Low Mana', 'Tree: Chakra of Thought', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Speed',
          type: 'INC',
          value: 15,
          flags: ModFlag.Attack,
          tags: [{ type: 'Condition', var: 'LowMana', neg: true }],
        }),
      ]);
      expect(parseModLine('Triggered Spells deal 40% increased Spell Damage', 'Tree: Invocated Efficiency', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 40,
          flags: ModFlag.Spell,
          tags: [{ type: 'SkillType', skillType: 'Triggered' }],
        }),
      ]);
      // Note: modParserPoe1.ts:548 precedes POE2_EXTRA_MOD_RULES for "Channelling Skills deal X% increased Damage";
      // verify the POE2_EXTRA_MOD_RULES rule itself produces Condition:Channelling Damage INC cleanly.
      const chanRule = POE2_EXTRA_MOD_RULES.find((r) =>
        r.pattern.test('Channelling Skills deal 25% increased Damage'),
      );
      expect(chanRule).toBeDefined();
      const chanMatch = 'Channelling Skills deal 25% increased Damage'.match(chanRule!.pattern)!;
      expect(chanRule!.build(chanMatch, 'Tree: Focused Channel')).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 25,
          tags: [{ type: 'SkillType', skillType: 'Channel' }],
        }),
      ]);
      expect(parseModLine('3% increased Skill Speed with Channelling Skills', 'Tree: Channelling Speed', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Speed',
          type: 'INC',
          value: 3,
          flags: ModFlag.Attack,
          tags: [{ type: 'Condition', var: 'Channelling' }],
        }),
        expect.objectContaining({
          name: 'Speed',
          type: 'INC',
          value: 3,
          flags: ModFlag.Spell,
          tags: [{ type: 'Condition', var: 'Channelling' }],
        }),
      ]);
      expect(parseModLine('8% increased Skill Speed while Shapeshifted', 'Tree: Primal Spirit', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Speed',
          type: 'INC',
          value: 8,
          flags: ModFlag.Attack,
          tags: [{ type: 'Condition', var: 'Shapeshifted' }],
        }),
        expect.objectContaining({
          name: 'Speed',
          type: 'INC',
          value: 8,
          flags: ModFlag.Spell,
          tags: [{ type: 'Condition', var: 'Shapeshifted' }],
        }),
      ]);
      expect(
        parseModLine(
          '30% increased Attack Damage if you have Shapeshifted to an Animal form Recently',
          'Tree: Shifted Strikes',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 30,
          flags: ModFlag.Attack,
          tags: [{ type: 'Condition', var: 'ShapeshiftToAnimal' }],
        }),
      ]);
      expect(
        parseModLine(
          '35% increased Spell Damage if you have consumed an Elemental Infusion Recently',
          'Tree: Empowering Infusions',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 35,
          flags: ModFlag.Spell,
          tags: [{ type: 'Condition', var: 'ConsumedElementalInfusionRecently' }],
        }),
      ]);
      expect(parseModLine('50% increased Fire Damage while Ignited', 'Tree: Molten Carapace', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'FireDamage',
          type: 'INC',
          value: 50,
          tags: [{ type: 'Condition', var: 'Ignited' }],
        }),
      ]);
      expect(parseModLine('+2% to Maximum Fire Resistance while Ignited', 'Tree: Molten Carapace', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'FireResistMax',
          type: 'BASE',
          value: 2,
          tags: [{ type: 'Condition', var: 'Ignited' }],
        }),
      ]);
      expect(parseModLine('Every Rage also grants 2% increased Spell Damage', 'Tree: Mystical Rage', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 2,
          flags: ModFlag.Spell,
          tags: [{ type: 'Multiplier', var: 'RageEffect' }],
        }),
      ]);
      expect(
        parseModLine(
          '25% increased Damage with Crossbows for each type of Ammunition fired in the past 10 seconds',
          'Tree: Full Salvo',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 25,
          flags: ModFlag.Crossbow,
          tags: [{ type: 'Multiplier', var: 'DifferentAmmoFired' }],
        }),
      ]);
      expect(parseModLine('Enemies you Mark take 10% increased Damage', 'Tree: Marked for Sickness', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'DamageTaken',
          type: 'INC',
          value: 10,
          target: 'enemy',
          tags: [{ type: 'Condition', var: 'Marked|EnemyMarked' }],
        }),
      ]);
      expect(
        parseModLine('Enemies you apply Incision to take 2% increased Physical Damage per Incision', 'Tree: Thousand Cuts', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'PhysicalDamageTaken',
          type: 'INC',
          value: 2,
          target: 'enemy',
          tags: [{ type: 'Multiplier', var: 'IncisionStack' }],
        }),
      ]);
      expect(
        parseModLine('Attacks used by Totems have 4% increased Attack Speed per Summoned Totem', 'Tree: Ancestral Unity', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'Speed',
          type: 'INC',
          value: 4,
          flags: ModFlag.Attack,
          keywordFlags: KeywordFlag.Totem,
          tags: [{ type: 'Multiplier', var: 'ActiveTotem' }],
        }),
      ]);
      expect(parseModLine('50% increased Attack Damage while on Low Life', 'Support: Direstrike', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 50,
          flags: ModFlag.Attack,
          tags: [{ type: 'Condition', var: 'LowLife' }],
        }),
      ]);
      expect(parseModLine('15% more Critical Damage Bonus against Blinded Enemies', 'Support: Blindside', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'CritMultiplier',
          type: 'MORE',
          value: 15,
          tags: [{ type: 'Condition', var: 'EnemyBlinded' }],
        }),
      ]);
      expect(parseModLine('Companions deal 15% increased Damage', 'Tree', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'CompanionDamage', type: 'INC', value: 15 }),
      ]);
      expect(parseModLine('10% increased Melee Damage', 'Tree: Melee and Projectile Damage', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Damage', type: 'INC', value: 10, flags: ModFlag.Melee }),
      ]);
      expect(parseModLine('10% increased Projectile Damage', 'Tree: Melee and Projectile Damage', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Damage', type: 'INC', value: 10, flags: ModFlag.Projectile }),
      ]);

      // S10.2: Arcane Surge on Critical Hit (gated by CritRecently per PoB 2) / Always
      expect(
        parseModLine('5% chance to Gain Arcane Surge when you deal a Critical Hit', 'Tree:2244', { game: 'poe2' }),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'ArcaneSurgeOnCritChance', type: 'BASE', value: 5 }),
          expect.objectContaining({
            name: 'Condition:ArcaneSurge',
            type: 'FLAG',
            value: true,
            tags: [{ type: 'Condition', var: 'CritRecently' }],
          }),
        ]),
      );
      expect(parseModLine('You have Arcane Surge', 'Tree: Constant Gale', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Condition:ArcaneSurge', type: 'FLAG', value: true }),
      ]);

      // S11: PoisonStacks & PoisonStacksMax
      expect(
        parseModLine('+1 to Maximum number of Poisons you can inflict on an Enemy', 'Tree', { game: 'poe2' }),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'PoisonStacksMax', type: 'BASE', value: 1 }),
        ]),
      );
      expect(parseModLine('Double Maximum Poison Stacks', 'Tree', { game: 'poe2' })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'PoisonStacksMax', type: 'MORE', value: 100 }),
        ]),
      );
      expect(
        parseModLine('Targets can be affected by +1 of your Poisons at the same time', 'Tree: Stacking Toxins', { game: 'poe2' }),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'PoisonStacks', type: 'BASE', value: 1 }),
        ]),
      );

      // S14.1: GemLevel (+all, +Nova, +Dex requirement) & gemBonus tokens
      expect(parseModLine('+2 to Level of all Skills', 'Ascendancy', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'GemLevel:all', type: 'BASE', value: 2 }),
      ]);
      expect(parseModLine('+1 to Level of all Nova Skill Gems', 'Item: Grim Cry', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'GemLevel:nova', type: 'BASE', value: 1 }),
      ]);
      expect(
        parseModLine('+2 to Level of all Skills with a Dexterity requirement', 'Tree: Motoric Implants', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'GemLevel:dexterity', type: 'BASE', value: 2 }),
      ]);
      expect(normalizeGemFilterTokens('Nova')).toBe('nova');
      expect(normalizeGemFilterTokens('Plant')).toBe('plant');
      expect(normalizeGemFilterTokens('Grenade')).toBe('grenade');
      expect(normalizeGemFilterTokens('Hazard')).toBe('hazard');
      expect(normalizeGemFilterTokens('Shapeshift')).toBe('shapeshift');

      const grimPillarsMock: GemDefinition = {
        id: 'poe2_grimpillars',
        name: { en: 'Grim Pillars', zh: '阴森之柱' },
        category: 'active',
        game: 'poe2',
        color: 'white',
        tags: ['area', 'cold', 'duration', 'nova', 'spell'],
        skillTypes: ['Area', 'Cold', 'Nova', 'Spell'],
        modFlags: ModFlag.Spell | ModFlag.Area,
        keywordFlags: KeywordFlag.Cold,
        stats: [],
      };
      expect(gemMatchesFilterKey(grimPillarsMock, 'nova')).toBe(true);
      expect(gemMatchesFilterKey(grimPillarsMock, 'grenade')).toBe(false);

      const hybridGrenadeMock: GemDefinition = {
        id: 'poe2_explosivegrenade',
        name: { en: 'Explosive Grenade', zh: '爆炸榴弹' },
        category: 'active',
        game: 'poe2',
        color: 'red',
        tags: ['area', 'attack', 'dexterity', 'fire', 'grenade', 'projectile', 'strength'],
        modFlags: ModFlag.Attack | ModFlag.Area | ModFlag.Projectile,
        keywordFlags: KeywordFlag.Fire,
        stats: [],
      };
      expect(gemMatchesFilterKey(hybridGrenadeMock, 'dexterity')).toBe(true);
      expect(gemMatchesFilterKey(hybridGrenadeMock, 'grenade')).toBe(true);
    });

    it('parses Wave 4N PoE 2 mechanics (ElementalGainAs, Leopold, PoisonFaster/Plaguefinger/Tacati/Esh, PointBlank, PriceOfPower, FranticFighter, BestialRage, GrinningImmolation, GoreSpike, PreemptiveStrike, Yoke, FoeSong & resolveSupportGemLevelBonus)', () => {
      // RC-1: Elemental Damage GainAs Cold/Fire/Lightning/Chaos
      expect(
        parseModLine('Gain 6% of Elemental Damage as Extra Cold Damage', 'Tree: Glaciation', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'ElementalDamageGainAsCold', type: 'BASE', value: 6 }),
      ]);
      expect(
        parseModLine('Gain 13% of Elemental Damage as Extra Fire Damage', 'Item: Wand', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'ElementalDamageGainAsFire', type: 'BASE', value: 13 }),
      ]);
      expect(
        parseModLine('Gain 40% of Lightning Damage as Extra Chaos Damage', "Support: Esh's Radiance", { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'LightningDamageGainAsChaos', type: 'BASE', value: 40 }),
      ]);

      // RC-2: Leopold's Applause exact wording
      expect(
        parseModLine(
          'Elemental Damage with Hits can Penetrate Resistances down to a minimum of -50%',
          "Item: Leopold's Applause",
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({ name: 'ElementalPenetrationMinimum', type: 'OVERRIDE', value: -50 }),
      ]);

      // RC-3: PoE 2 Poison faster, Plaguefinger, Tacati's Ire
      expect(parseModLine('Poisons you inflict deal Damage 15% faster', 'Tree', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'PoisonFaster', type: 'INC', value: 15 }),
      ]);
      expect(parseModLine('Damaging Ailments you inflict deal Damage 12% faster', 'Tree', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'AilmentFaster', type: 'INC', value: 12 }),
      ]);
      expect(parseModLine('Poisons you inflict deal Damage 2% faster per Rage', "Support: Tacati's Ire", { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'PoisonFaster',
          type: 'INC',
          value: 2,
          tags: [{ type: 'Multiplier', var: 'Rage' }],
        }),
      ]);
      expect(
        parseModLine('All Damage from Hits Contributes to Poison Magnitude', 'Item: Plaguefinger', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'AllDamageCanPoison', type: 'FLAG', value: true }),
      ]);

      // RC-5: Point Blank split-line variant
      expect(
        parseModLine('Projectiles deal 20% more Hit damage to targets in the first 3.5 metres', 'Tree: Point Blank', { game: 'poe2' }),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'PointBlank', type: 'FLAG', value: true }),
          expect.objectContaining({
            name: 'Damage',
            type: 'MORE',
            value: 20,
            tags: [{ type: 'Condition', var: 'DistanceRamp:35:1,70:0' }],
          }),
        ]),
      );

      // RC-10: Price of Power, Frantic Fighter, Bestial Rage, Grinning Immolation, Gore Spike, Preemptive Strike, Yoke, Foe Song
      expect(
        parseModLine('Spells consume a Power Charge if able to deal 40% more Damage', 'Tree: Price of Power', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'PriceOfPowerSpellMore', type: 'BASE', value: 40 }),
      ]);
      expect(
        parseModLine('100% increased Attack Damage while Surrounded', 'Tree: Frantic Fighter', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 100,
          flags: ModFlag.Attack,
          tags: [{ type: 'Condition', var: 'Surrounded' }],
        }),
      ]);
      expect(
        parseModLine('Every 10 Rage also grants 12% increased Physical Damage', 'Tree: Bestial Rage', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'PhysicalDamage',
          type: 'INC',
          value: 12,
          tags: [{ type: 'PerStat', stat: 'Rage', div: 10 }],
        }),
      ]);
      expect(parseModLine('50% more Critical Damage Bonus', 'Tree: Grinning Immolation', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'CritMultiplier', type: 'MORE', value: 50 }),
      ]);
      expect(
        parseModLine('1% increased Critical Damage Bonus per 50 current Life', 'Tree: Gore Spike', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'CritDamageBonusInc',
          type: 'INC',
          value: 1,
          tags: [{ type: 'PerStat', stat: 'Life', div: 50 }],
        }),
      ]);
      expect(
        parseModLine(
          '100% increased Critical Damage Bonus against Enemies that are on Full Life',
          'Tree: Preemptive Strike',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'CritMultiplier',
          type: 'INC',
          value: 100,
          tags: [{ type: 'Condition', var: 'EnemyFullLife' }],
        }),
      ]);
      expect(
        parseModLine(
          'Enemies take 10% increased Damage for each type of Ailment you have inflicted on them',
          'Item: Yoke of Suffering',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({ name: 'EnemyDamageTakenPerAilmentType', type: 'BASE', value: 10 }),
      ]);
      expect(
        parseModLine(
          'Transforms all Cold and Lightning modifiers on the item into equivalent Fire modifiers',
          'Item: Foe Song',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({ name: 'ItemTransformsColdLightToFire', type: 'FLAG', value: true }),
      ]);

      // gemBonus: resolveSupportGemLevelBonus for Mastery supports & Uhtred's Omen / Dialla's Desire
      const cometMock: GemDefinition = {
        id: 'poe2_comet',
        name: { en: 'Comet', zh: '彗星' },
        category: 'active',
        game: 'poe2',
        color: 'blue',
        tags: ['area', 'cold', 'spell'],
        modFlags: ModFlag.Spell | ModFlag.Area,
        keywordFlags: KeywordFlag.Cold,
        stats: [],
      };
      const coldMasteryMock: GemDefinition = {
        id: 'poe2_coldmasterysupport',
        name: { en: 'Cold Mastery', zh: '冰霜专精' },
        category: 'support',
        game: 'poe2',
        color: 'blue',
        tags: ['cold', 'support'],
        modFlags: 0,
        keywordFlags: 0,
        stats: [],
        compiledMods: [
          { name: 'SupportedGemLevel:Cold', type: 'BASE', value: 1, flags: 0, keywordFlags: 0 },
        ],
      };
      const lightMasteryMock: GemDefinition = {
        ...coldMasteryMock,
        id: 'poe2_lightningmasterysupport',
        name: { en: 'Lightning Mastery', zh: '闪电专精' },
        compiledMods: [
          { name: 'SupportedGemLevel:Lightning', type: 'BASE', value: 1, flags: 0, keywordFlags: 0 },
        ],
      };
      const uhtredOmenMock: GemDefinition = {
        id: 'poe2_uhtredomensupport',
        name: { en: "Uhtred's Omen", zh: '乌特雷德的预兆' },
        category: 'support',
        game: 'poe2',
        color: 'blue',
        tags: ['support'],
        modFlags: 0,
        keywordFlags: 0,
        stats: [],
        compiledMods: [
          { name: 'SupportedGemLevel', type: 'BASE', value: 2, flags: 0, keywordFlags: 0 },
        ],
      };
      expect(resolveSupportGemLevelBonus(coldMasteryMock, cometMock)).toEqual({
        levelBonus: 1,
        qualityBonus: 0,
      });
      expect(resolveSupportGemLevelBonus(lightMasteryMock, cometMock)).toEqual({
        levelBonus: 0,
        qualityBonus: 0,
      });
      expect(resolveSupportGemLevelBonus(uhtredOmenMock, cometMock)).toEqual({
        levelBonus: 2,
        qualityBonus: 0,
      });
    });

    it('parses Wave 4O PoE 2 mechanics (NonDamagingAilment->Shock, Withered->WitherEffect, Sniper DistanceRamp, conditional duration/projectiles, Falcon Dive, Block-Fire, semantic flags)', () => {
      // Non-Damaging Ailment Magnitude expands to ShockMagnitude/ChillMagnitude/FreezeBuildup (PoB2 ModParser.lua:818-820)
      expect(
        parseModLine('30% increased Magnitude of Non-Damaging Ailments you inflict', 'Item: Maligaro', { game: 'poe2' }),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'ShockMagnitude', type: 'INC', value: 30 }),
          expect.objectContaining({ name: 'ChillMagnitude', type: 'INC', value: 30 }),
          expect.objectContaining({ name: 'FreezeBuildup', type: 'INC', value: 30 }),
          expect.objectContaining({ name: 'NonDamagingAilmentMagnitude', type: 'INC', value: 30 }),
        ]),
      );

      // Conditional ailment magnitude no longer leaks unconditionally (The Noble Wolf, Cruel Fate)
      expect(
        parseModLine('25% increased Magnitude of Ailments you inflict against Marked Enemies', 'Tree:2745', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'AilmentMagnitude',
          type: 'INC',
          value: 25,
          tags: [{ type: 'Condition', var: 'EnemyMarked' }],
        }),
      ]);
      expect(
        parseModLine(
          '20% increased Magnitude of Non-Damaging Ailments you inflict with Critical Hits',
          'Tree:18465',
          { game: 'poe2' },
        ),
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'ShockMagnitude',
            type: 'INC',
            value: 20,
            tags: [{ type: 'Condition', var: 'CriticalStrike' }],
          }),
        ]),
      );

      // Withered Magnitude emits WitherEffect (consumed by engine.ts) alongside WitheredMagnitude
      expect(parseModLine('20% increased Withered Magnitude', 'Gloves', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'WitherEffect', type: 'INC', value: 20 }),
        expect.objectContaining({ name: 'WitheredMagnitude', type: 'INC', value: 20 }),
      ]);

      // Conditional Projectile Damage & Crit ("against Enemies further than 6m") attach EnemyDistanceGt:60
      expect(
        parseModLine('Projectiles deal 15% increased Damage with Hits against Enemies further than 6m', 'Tree:10648', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 15,
          flags: ModFlag.Projectile | ModFlag.Hit,
          tags: [{ type: 'Condition', var: 'EnemyDistanceGt:60' }],
        }),
      ]);
      expect(
        parseModLine('Projectiles have 25% increased Critical Hit Chance against Enemies further than 6m', 'Tree:8904', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'CritChance',
          type: 'INC',
          value: 25,
          flags: ModFlag.Projectile,
          tags: [{ type: 'Condition', var: 'EnemyDistanceGt:60' }],
        }),
      ]);

      // Sniper (Tree:11526): both full and split line 2 emit Bow CritChance with DistanceRamp:35:0,70:1
      for (const sniperLine of [
        'Arrows gain Critical Hit Chance as they travel farther, up to 40% increased Critical Hit Chance after 7 metres',
        '40% increased Critical Hit Chance after 7 metres',
      ]) {
        expect(parseModLine(sniperLine, 'Tree:11526', { game: 'poe2' })).toEqual([
          expect.objectContaining({
            name: 'CritChance',
            type: 'INC',
            value: 40,
            flags: ModFlag.Bow,
            tags: [{ type: 'Condition', var: 'DistanceRamp:35:0,70:1' }],
          }),
        ]);
      }

      // Moment of Truth, Dynamism, Supportive Ancestors (Totem Damage + Totem Cast Speed)
      expect(
        parseModLine(
          "25% increased Critical Damage Bonus if you've dealt a Non-Critical Hit Recently",
          'Tree:17548',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'CritDamageBonusInc',
          type: 'INC',
          value: 25,
          tags: [{ type: 'Condition', var: 'NonCritRecently' }],
        }),
      ]);
      expect(
        parseModLine("40% increased Damage if you've Triggered a Skill Recently", 'Tree:3688', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 40,
          tags: [{ type: 'Condition', var: 'TriggeredSkillRecently' }],
        }),
      ]);
      expect(parseModLine('25% increased Damage while you have a Totem', 'Tree:19249', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 25,
          tags: [{ type: 'Condition', var: 'HaveTotem' }],
        }),
      ]);
      expect(
        parseModLine('Spells Cast by Totems have 3% increased Cast Speed per Summoned Totem', 'Tree:19249', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'Speed',
          type: 'INC',
          value: 3,
          keywordFlags: KeywordFlag.Totem,
        }),
      ]);

      // Conditional Ailment Durations & Elemental Exposure Effect
      expect(
        parseModLine('40% increased Duration of Poisons you inflict against Slowed Enemies', 'Tree:261', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'EnemyPoisonDuration',
          type: 'INC',
          value: 40,
          tags: [{ type: 'Condition', var: 'EnemySlowed' }],
        }),
      ]);
      expect(
        parseModLine('20% increased duration of Ailments you inflict against Cursed Enemies', 'Tree:5594', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'EnemyAilmentDuration',
          type: 'INC',
          value: 20,
          tags: [{ type: 'Condition', var: 'EnemyCursed' }],
        }),
      ]);
      expect(parseModLine('5% increased Duration of Damaging Ailments on Enemies', 'Jewel:32763', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'DamagingAilmentDuration', type: 'INC', value: 5 }),
      ]);
      expect(parseModLine('25% increased Fire Exposure Effect', 'Tree:19715', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'FireExposureEffect', type: 'INC', value: 25 }),
      ]);

      // Falcon Dive (capped PerStat Accuracy) & Block-Chance Fire Gain
      expect(
        parseModLine('1% increased Attack Speed per 400 Accuracy Rating, up to 20%', 'Tree:60034', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'Speed',
          type: 'INC',
          value: 1,
          flags: ModFlag.Attack,
          tags: [{ type: 'PerStat', stat: 'Accuracy', div: 400, limit: 20, limitTotal: true }],
        }),
      ]);
      expect(
        parseModLine('Gain 1% of damage as Fire damage per 1% Chance to Block', 'Tree: Shield', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'DamageGainAsFire',
          type: 'BASE',
          value: 1,
          tags: [{ type: 'PerStat', stat: 'BlockChance', div: 1 }],
        }),
      ]);

      // Wave 4O Semantic Flags (Ancestral Empowerment, Amazon Critical Strike, Companion Damage, Aftershock)
      expect(
        parseModLine('Every second Slam Skill you use yourself is Ancestrally Boosted', 'Tree:3762', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'AncestralEmpowerment',
          type: 'FLAG',
          value: true,
          tags: [{ type: 'SkillType', skillType: 'Slam' }],
        }),
        expect.objectContaining({
          name: 'Condition:AncestrallyBoosted',
          type: 'FLAG',
          value: true,
          tags: [{ type: 'SkillType', skillType: 'Slam' }],
        }),
      ]);
      expect(parseModLine('Chance to Hit with Attacks can exceed 100%', 'Tree:9294', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'HitChanceCanExceed100',
          type: 'FLAG',
          value: true,
          tags: [{ type: 'SkillType', skillType: 'Attack' }],
        }),
      ]);
      expect(
        parseModLine('Gain additional Critical Hit Chance equal to 25% of excess chance to Hit with Attacks', 'Tree:9294', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'CritChance',
          type: 'BASE',
          value: 0.25,
          tags: [
            { type: 'Multiplier', var: 'ExcessHitChance' },
            { type: 'SkillType', skillType: 'Attack' },
          ],
        }),
      ]);
      expect(
        parseModLine('Increases and Reductions to Companion Damage also apply to you', 'Tree: Companion', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'CompanionDamageAppliesToPlayer', type: 'FLAG', value: true }),
      ]);
      expect(
        parseModLine('10% chance for Mace Slam Skills you use yourself to cause an additional Aftershock', 'Tree: Slam', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'AftershockChance',
          type: 'BASE',
          value: 10,
          flags: ModFlag.Mace,
          tags: [{ type: 'SkillType', skillType: 'Slam' }],
        }),
      ]);
    });

    it('parses Wave 4O-B PoE 2 mechanics (ExtraExposure, Ballista Speed, Electrocution, Molten One, Strike Twice, Wyvern Breath, Crit Bleed, Aftershocks, Ring Effect, Bonded & gemBonus PoE 2 tags)', () => {
      // Stripped Defences & elemental Exposure extra reduction
      expect(
        parseModLine('Exposure you inflict lowers Resistances by an additional 5%', 'Tree: Stripped Defences', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'ExtraExposure', type: 'BASE', value: 5 })]);
      expect(
        parseModLine('Fire Exposure you inflict lowers total Fire Resistance by an extra 4%', 'Tree: Fire', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'ExtraFireExposure', type: 'BASE', value: 4 })]);

      // Ballista Attack Speed (Kept at Bay / Ballista Attack Speed)
      expect(
        parseModLine('Attacks used by Ballistas have 10% increased Attack Speed', 'Tree: Kept at Bay', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'Speed',
          type: 'INC',
          value: 10,
          flags: ModFlag.Attack,
          keywordFlags: KeywordFlag.Totem,
        }),
      ]);

      // Electrocution enemy damage taken
      expect(
        parseModLine('Enemies you Electrocute have 20% increased Damage taken', 'Tree: Electrocution', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'EnemyDamageTaken',
          type: 'INC',
          value: 20,
          tags: [{ type: 'Condition', var: 'EnemyElectrocuted' }],
        }),
      ]);

      // The Molten One's Gift & Strike Twice
      expect(
        parseModLine(
          'Fully Broken Armour you inflict also increases Fire Damage Taken from Hits',
          "Tree: The Molten One's Gift",
          { game: 'poe2' },
        ),
      ).toEqual([expect.objectContaining({ name: 'ArmourBreakFireDamageTaken', type: 'FLAG', value: true })]);
      expect(
        parseModLine('Targets can be affected by two of your Shocks at the same time', 'Tree: Strike Twice', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'ShockCanStack', type: 'FLAG', value: true }),
        expect.objectContaining({ name: 'ShockStacksMax', type: 'OVERRIDE', value: 2 }),
      ]);

      // Wyvern's Breath conditional Elemental Ailment Chance & Bleeding Chance on Critical Hit
      expect(
        parseModLine(
          '40% increased chance to inflict Elemental Ailments if you have Shapeshifted to an Animal form Recently',
          "Tree: Wyvern's Breath",
          { game: 'poe2' },
        ),
      ).toEqual(['IgniteChance', 'FreezeChance', 'ShockChance'].map(name =>
        expect.objectContaining({
          name,
          type: 'INC',
          value: 40,
          tags: [{ type: 'Condition', var: 'ShapeshiftedToAnimalRecently|Shapeshifted' }],
        }),
      ));
      expect(
        parseModLine('10% chance to inflict Bleeding on Critical Hit with Attacks', 'Tree: Bleed Crit', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'BleedChance',
          type: 'BASE',
          value: 10,
          flags: ModFlag.Attack,
          tags: [{ type: 'Condition', var: 'CriticalStrike' }],
        }),
      ]);

      // Split the Earth / Mace Aftershock Chance (plural Aftershocks & Strike)
      expect(
        parseModLine('8% chance for Mace Slam Skills you use yourself to cause Aftershocks', 'Tree: Mace', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'AftershockChance',
          type: 'BASE',
          value: 8,
          flags: ModFlag.Mace,
          tags: [{ type: 'SkillType', skillType: 'Slam' }],
        }),
      ]);
      expect(
        parseModLine(
          '10% chance for Mace Strike Skills you use yourself to cause Aftershocks, dealing',
          'Tree: Split the Earth',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'AftershockChance',
          type: 'BASE',
          value: 10,
          flags: ModFlag.Mace,
          tags: [{ type: 'SkillType', skillType: 'Strike' }],
        }),
      ]);

      // Entropic Incarnation, Pinpoint Shot, Unholy Might triggers, Ring Effect, Bonded Ward/Armour Break
      expect(
        parseModLine('Minions gain 10% of Physical Damage as Chaos Damage', 'Tree: Entropic Incarnation', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'MinionPhysicalDamageGainAsChaos',
          type: 'BASE',
          value: 10,
          keywordFlags: KeywordFlag.Minion,
        }),
      ]);
      expect(
        parseModLine(
          'Attacks gain increased Accuracy Rating equal to their Critical Hit Chance',
          'Tree: Pinpoint Shot',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({ name: 'AccuracyFromCritChance', type: 'FLAG', value: true, flags: ModFlag.Attack }),
      ]);
      expect(parseModLine('Gain Unholy Might during Flask effect', 'Item', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Condition:UnholyMight',
          type: 'FLAG',
          value: true,
          tags: [{ type: 'Condition', var: 'UsingFlask' }],
        }),
      ]);
      expect(parseModLine('33% increased bonuses gained from right Equipped Ring', 'Item: Belt', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'Ring2Effect', type: 'INC', value: 33 }),
      ]);
      expect(
        parseModLine(
          'Bonded: Break Armour on Critical Hit with Spells equal to 36% of Physical Damage dealt',
          'Rune',
          { game: 'poe2', allowBonded: true },
        ),
      ).toEqual([
        expect.objectContaining({ name: 'SpellCritBreakArmourPct', type: 'BASE', value: 36, flags: ModFlag.Spell }),
      ]);
      expect(
        parseModLine('Bonded: Gain 4% of maximum Life as Extra maximum Runic Ward', 'Rune', { game: 'poe2',
          allowBonded: true,
        }),
      ).toEqual([expect.objectContaining({ name: 'LifeGainAsWard', type: 'BASE', value: 4 })]);

      // Fortified Location: "per Summoned Totem in your Presence"
      expect(
        parseModLine('10% increased Attack Damage per Summoned Totem in your Presence', 'Tree: Fortified Location', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 10,
          flags: ModFlag.Attack,
          tags: [{ type: 'Multiplier', var: 'ActiveTotem' }],
        }),
      ]);

      // gemBonus.ts: PoE 2 crossbow / bear / mark / apostrophe skill-name matching
      const crossbowMock = {
        id: 'poe2_siegecascade',
        game: 'poe2',
        name: { en: 'Siege Cascade', zh: '攻城瀑雨' },
        category: 'active',
        color: 'red',
        tags: ['attack', 'area', 'projectile'],
        skillTypes: ['CrossbowSkill', 'Attack', 'Area'],
        modFlags: ModFlag.Attack | ModFlag.Projectile | ModFlag.Area,
        keywordFlags: KeywordFlag.Attack,
      } as unknown as GemDefinition;
      expect(gemMatchesFilterKey(crossbowMock, 'crossbow')).toBe(true);
      expect(gemMatchesFilterKey(crossbowMock, 'spear')).toBe(false);

      const markMock = {
        id: 'poe2_snipersmark',
        game: 'poe2',
        name: { en: "Sniper's Mark", zh: '狙击印记' },
        category: 'active',
        color: 'green',
        tags: ['mark', 'spell'],
        skillTypes: ['Mark', 'Spell'],
        modFlags: ModFlag.Spell,
        keywordFlags: KeywordFlag.Spell,
      } as unknown as GemDefinition;
      expect(gemMatchesFilterKey(markMock, 'mark')).toBe(true);
      expect(gemMatchesFilterKey(markMock, "sniper's+mark")).toBe(true);
      expect(gemMatchesFilterKey(markMock, 'sniper’s+mark')).toBe(true);
    });

    it('parses Wave 4P PoE 2 mechanics (LifeCost Chaos Gain, Casting Cascade, One with the Storm, Totem AoE, Boon of the Beast, Eldritch Empowerment 0.4, Invigorating Archon, Catalysis)', () => {
      expect(
        parseModLine('Skills gain 1% of Damage as Chaos Damage per 3 Life Cost', 'Item', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'DamageGainAsChaos',
          type: 'BASE',
          value: 1,
          tags: [{ type: 'PerStat', stat: 'LifeCost', div: 3 }],
        }),
      ]);
      expect(
        parseModLine(
          "6% increased Cast Speed for each different Spell you've Cast in the last eight seconds",
          'Tree: Casting Cascade',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'Speed',
          type: 'INC',
          value: 6,
          flags: ModFlag.Cast,
          tags: [{ type: 'Multiplier', var: 'NonInstantSpellCastRecently' }],
        }),
      ]);
      expect(
        parseModLine(
          'Quarterstaff Skills that consume Power Charges count as consuming an additional Power Charge',
          'Tree: One with the Storm',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'QuarterstaffSkillsConsumeAdditionalPowerCharge',
          type: 'FLAG',
          value: true,
        }),
        expect.objectContaining({
          name: 'Multiplier:ExtraConsumablePowerCharges',
          type: 'BASE',
          value: 1,
          flags: ModFlag.Attack,
          tags: [{ type: 'Condition', var: 'UsingStaff|UsingQuarterstaff' }],
        }),
      ]);
      expect(
        parseModLine('20% increased Area of Effect for Skills used by Totems', 'Tree: Mighty Trunk', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'AreaOfEffect',
          type: 'INC',
          value: 20,
          keywordFlags: KeywordFlag.Totem,
        }),
      ]);
      expect(
        parseModLine(
          'Spells deal 30% more Damage when Sacrificing Energy Shield',
          'Tree: Eldritch Empowerment',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({ name: 'EldritchEmpowerment', type: 'FLAG', value: true }),
      ]);
      expect(
        parseModLine(
          'When you Shapeshift to Human form, gain 10% increased Spell Damage per second you were Shapeshifted, up to a maximum of 80%, for 8 seconds',
          'Tree: Boon of the Beast',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 10,
          flags: ModFlag.Spell,
        }),
      ]);
      expect(
        parseModLine(
          'Archon Buffs also grant +20% to all Elemental Resistances',
          'Tree: Invigorating Archon',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'ElementalResist',
          type: 'BASE',
          value: 20,
          tags: [{ type: 'Condition', var: 'ArchonBuff' }],
        }),
      ]);
      expect(
        parseModLine(
          '5% of Physical Damage from Hits taken as Damage of a Random Element',
          'Tree: Catalysis',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'PhysicalDamageTakenAsRandomElement',
          type: 'BASE',
          value: 5,
        }),
      ]);
    });

    it('parses Wave 4Q PoE 2 mechanics (Demolitionist split-line, Penetrate split-line, Engineered Blaze, Marked for Death, Splitting Ground, Critical Weakness, Intimidate, Sustainable Practices)', () => {
      expect(
        parseModLine('Gain 4% of Damage as Extra Fire Damage for', 'Tree: Demolitionist', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'DamageGainAsFire',
          type: 'BASE',
          value: 4,
          tags: [{ type: 'Multiplier', var: 'DifferentGrenadeFired' }],
        }),
      ]);
      expect(
        parseModLine('to 25% of the Accuracy Rating on the Weapon', 'Tree: Penetrate', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'WeaponAccuracyAsAddedPhysPct',
          type: 'BASE',
          value: 25,
          flags: ModFlag.Attack,
        }),
      ]);
      expect(
        parseModLine(
          "4% increased Area of Effect for Attacks per Enemy you've Ignited in the last 8 seconds, up to 40%",
          'Tree: Engineered Blaze',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'AreaOfEffect',
          type: 'INC',
          value: 4,
          flags: ModFlag.Attack,
        }),
      ]);
      expect(parseModLine('Culling Strike against Enemies you Mark', 'Tree: Marked for Death', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'CullingStrike',
          type: 'FLAG',
          value: true,
          tags: [{ type: 'Condition', var: 'EnemyMarked' }],
        }),
      ]);
      expect(
        parseModLine(
          'Skills which create Fissures have a 20% chance to create an additional Fissure',
          'Tree: Splitting Ground',
          { game: 'poe2' },
        ),
      ).toEqual([expect.objectContaining({ name: 'AdditionalFissureChance', type: 'BASE', value: 20 })]);
      expect(
        parseModLine('Critical Hits with Spells apply 5 Stacks of Critical Weakness', 'Item', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'ApplyCriticalWeaknessOnSpellCrit',
          type: 'BASE',
          value: 5,
          flags: ModFlag.Spell,
        }),
        expect.objectContaining({ name: 'ApplyCriticalWeakness', type: 'FLAG', value: true }),
      ]);
      expect(parseModLine('25% chance to Intimidate Enemies for 4 seconds on Hit', 'Item', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'ChanceToIntimidateOnHit', type: 'BASE', value: 25 }),
      ]);
      expect(
        parseModLine('30% of Evasion Rating also grants Elemental Damage reduction', 'Tree: Sustainable Practices', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'EvasionAsEleReductionPct', type: 'BASE', value: 30 })]);
    });

    it('parses Wave 4R PoE 2 Exposure source & charge/infusion/armour-break semantic rules', () => {
      expect(
        parseModLine('Hits that Heavy Stun inflict Fire Exposure', 'Tree: Overheating Blow', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'FireExposureChance', type: 'BASE', value: 100 })]);
      expect(
        parseModLine('25% chance to inflict Lightning Exposure on Hit', 'Item', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'LightningExposureChance', type: 'BASE', value: 25 })]);
      expect(
        parseModLine(
          'Skills have 10% chance to not remove Charges but still count as consuming them',
          'Tree: The Fabled Stag',
          { game: 'poe2' },
        ),
      ).toEqual([expect.objectContaining({ name: 'ChanceToNotRemoveCharges', type: 'BASE', value: 10 })]);
      expect(
        parseModLine(
          'Skills have 10% chance to not remove Elemental Infusions but still count as consuming them',
          'Tree: Everlasting Infusions',
          { game: 'poe2' },
        ),
      ).toEqual([expect.objectContaining({ name: 'ChanceToNotRemoveInfusions', type: 'BASE', value: 10 })]);
      expect(
        parseModLine('Break 50% of Armour on Heavy Stunning an Enemy', 'Tree: Shattering Blow', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'ArmourBreakOnHeavyStunPct', type: 'BASE', value: 50 })]);
    });

    it('parses Wave 4T Chronomancer & Infusion rules (Apex of the Moment, Now and Again, Max Infusions)', () => {
      expect(
        parseModLine('Enemies in your Presence are Slowed by 20%', 'Tree: Apex of the Moment', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'EnemyActionSpeed', type: 'INC', value: -20 }),
        expect.objectContaining({ name: 'Condition:EnemySlowed', type: 'FLAG', value: true }),
      ]);
      expect(
        parseModLine('Cascadable Spells have 20% chance to Echo', 'Tree: Now and Again', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'SpellEchoChance', type: 'BASE', value: 20, flags: ModFlag.Spell }),
      ]);
      expect(
        parseModLine('Repeatable Spells have 20% chance to Repeat', 'Tree: Now and Again', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'SpellRepeatChance', type: 'BASE', value: 20, flags: ModFlag.Spell }),
      ]);
      expect(parseModLine('+1 to maximum Lightning Infusions', 'Tree: Shocking Limit', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'MaxLightningInfusions', type: 'BASE', value: 1 }),
      ]);
    });

    it('parses Wave 4U PoE 2 Gem Studded thresholds, Grand Spectrum Spirit, Block overrides, ES bypass & gemBonus plural filters', () => {
      expect(
        parseModLine(
          '5% increased Maximum Life if you have at least 10 Red Support Gems Socketed',
          'Tree: Gem Studded',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'Life',
          type: 'INC',
          value: 5,
          tags: [{ type: 'Condition', var: 'MultiplierThreshold:RedSupportGems:10' }],
        }),
      ]);
      expect(
        parseModLine(
          '5% increased Maximum Mana if you have at least 10 Blue Support Gems Socketed',
          'Tree: Gem Studded',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'Mana',
          type: 'INC',
          value: 5,
          tags: [{ type: 'Condition', var: 'MultiplierThreshold:BlueSupportGems:10' }],
        }),
      ]);
      expect(
        parseModLine(
          '5% increased Movement Speed if you have at least 10 Green Support Gems Socketed',
          'Tree: Gem Studded',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'MovementSpeed',
          type: 'INC',
          value: 5,
          tags: [{ type: 'Condition', var: 'MultiplierThreshold:GreenSupportGems:10' }],
        }),
      ]);
      expect(
        parseModLine(
          '+2% to Maximum Fire Resistance if you have at least 5 Red Support Gems Socketed',
          'Tree: Unnatural Resilience',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'FireResistMax',
          type: 'BASE',
          value: 2,
          tags: [{ type: 'Condition', var: 'MultiplierThreshold:RedSupportGems:5' }],
        }),
      ]);
      expect(parseModLine('2% increased Spirit per socketed Grand Spectrum', 'Item: Grand Spectrum', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Spirit',
          type: 'INC',
          value: 2,
          tags: [{ type: 'Multiplier', var: 'GrandSpectrum' }],
        }),
      ]);
      expect(parseModLine('Maximum Block chance is 75%', 'Tree: Turtle Charm', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'BlockChanceMax', type: 'OVERRIDE', value: 75 }),
      ]);
      expect(
        parseModLine(
          "Gain 35% Base Chance to Block from Equipped Shield instead of the Shield's value",
          'Tree: Turtle Charm',
          { game: 'poe2' },
        ),
      ).toEqual([expect.objectContaining({ name: 'ShieldBlockChanceOverride', type: 'OVERRIDE', value: 35 })]);
      expect(parseModLine('5% of Damage taken bypasses Energy Shield', 'Tree: Heavy Buffer', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'DamageTakenBypassesES', type: 'BASE', value: 5 }),
      ]);
      expect(parseModLine('No inherent Mana Regeneration', 'Tree', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'NoInherentManaRegen', type: 'FLAG', value: true }),
      ]);
      expect(parseModLine('Regenerate Mana equal to 6% of maximum Life per second', 'Tree', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'ManaRegen', type: 'BASE', value: 1,
          tags: [{ type: 'PercentStat', stat: 'Life', percent: 6 }] }),
      ]);

      // gemBonus.ts plural & spelling normalization (Warcries/Totems/Minions/Golems/Channelled)
      expect(normalizeGemFilterTokens('Warcries')).toBe('warcry');
      expect(normalizeGemFilterTokens('Minions')).toBe('minion');
      expect(normalizeGemFilterTokens('Totems')).toBe('totem');
      expect(normalizeGemFilterTokens('Golems')).toBe('golem');
      expect(normalizeGemFilterTokens('Channelled Fire Skills')).toBe('channelling+fire');
    });

    it('parses Wave 4V PoE 2 Open Weakness speed, Lich Eternal Life & Rage regeneration rules', () => {
      expect(
        parseModLine(
          '20% increased Movement Speed while an enemy with an Open Weakness is in your Presence',
          'Tree: Reveal Weakness',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'MovementSpeed',
          type: 'INC',
          value: 20,
          tags: [{ type: 'Condition', var: 'OpenWeaknessEnemyPresence|EnemyHasOpenWeakness|EnemyOpenWeakness' }],
        }),
      ]);
      expect(parseModLine('Your Life cannot change while you have Energy Shield', 'Tree: Eternal Life', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'LifeCannotChangeWhileES', type: 'FLAG', value: true }),
      ]);
      expect(parseModLine('No Inherent loss of Rage', 'Tree: Shaman', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'NoInherentRageLoss', type: 'FLAG', value: true }),
      ]);
      expect(parseModLine('Regenerate 6% of your maximum Rage per second', 'Tree: Shaman', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'RageRegenPct', type: 'BASE', value: 6 }),
      ]);
      expect(
        parseModLine(
          'Increases and Reductions to Mana Regeneration Rate also apply to Rage Regeneration Rate',
          'Tree: Shaman',
          { game: 'poe2' },
        ),
      ).toEqual([expect.objectContaining({ name: 'ManaRegenAppliesToRageRegen', type: 'FLAG', value: true })]);
    });

    it('parses Wave 4W PoE 2 Hollow Palm Evasion Rating, Mana-as-Armour, and Unarmed Melee added damage rules', () => {
      expect(
        parseModLine('1% more Attack Speed per 25 Item Evasion Rating on Equipped Armour Items', 'Tree:64601', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'HollowPalmTechnique', type: 'FLAG', value: true }),
        expect.objectContaining({
          name: 'HollowPalmAttackSpeedPerEvasion',
          type: 'BASE',
          value: 1 / 25,
          flags: ModFlag.Attack,
        }),
      ]);
      expect(parseModLine('Gain 40% of Maximum Mana as Armour', 'Item:9', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Armour',
          type: 'BASE',
          value: 0.4,
          tags: [{ type: 'PerStat', stat: 'Mana', div: 1 }],
        }),
      ]);
      expect(parseModLine('Adds 1 to 104 Lightning Damage to Unarmed Melee Hits', 'Item:19', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'LightningMin',
          type: 'BASE',
          value: 1,
          flags: ModFlag.Attack | ModFlag.Melee,
          tags: [{ type: 'Condition', var: 'Unarmed' }],
        }),
        expect.objectContaining({
          name: 'LightningMax',
          type: 'BASE',
          value: 104,
          flags: ModFlag.Attack | ModFlag.Melee,
          tags: [{ type: 'Condition', var: 'Unarmed' }],
        }),
      ]);
    });

    it('parses Wave 4X PoE 2 Cooldown/Shock/Curse/Totem/Unlucky semantic rules', () => {
      expect(
        parseModLine('Skills have 33% chance to not consume a Cooldown when used', 'Tree:10987', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'ChanceToNotConsumeCooldown', type: 'BASE', value: 33 })]);
      expect(
        parseModLine('25% chance on Consuming a Shock on an Enemy to reapply it', 'Tree:8273', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'ChanceToReapplyShockOnConsume', type: 'BASE', value: 25 })]);
      expect(parseModLine('Your Curses have infinite Duration', 'Tree:27667', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'InfiniteCurseDuration', type: 'FLAG', value: true }),
      ]);
      expect(parseModLine('Unlimited number of Summoned Totems', 'Tree:45202', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'UnlimitedTotems', type: 'FLAG', value: true }),
      ]);
      expect(parseModLine('Enemy Critical Hit Chance against you is Unlucky', 'Tree:34313', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'EnemyUnluckyCrit', type: 'FLAG', value: true }),
        expect.objectContaining({ name: 'EnemyCritChanceUnlucky', type: 'FLAG', value: true }),
      ]);
      expect(
        parseModLine('Damage of Enemies Hitting you is Unlucky while you are on Low Life', 'Item:2', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'EnemyDamageUnlucky',
          type: 'FLAG',
          value: true,
          tags: [{ type: 'Condition', var: 'LowLife' }],
        }),
      ]);
    });

    it('parses negative and range-interpolated socketed gem level & quality modifiers in gemBonus (Wave 5A/5B)', () => {
      expect(
        parseSocketedGemBonuses([
          '-2 to Level of Socketed Support Gems',
          '+2 to Level of Socketed AoE Gems',
          '-5% to Quality of Socketed Gems',
          '{range:1}+(5-8) to Level of Socketed Gems',
          '{range:0.5}+(5-8)% to Quality of Socketed Support Gems',
        ]),
      ).toEqual([
        { kind: 'level', filterKey: 'support', activeOnly: false, supportOnly: true, value: -2 },
        { kind: 'level', filterKey: 'area', activeOnly: false, supportOnly: false, value: 2 },
        { kind: 'quality', filterKey: 'all', activeOnly: false, supportOnly: false, value: -5 },
        { kind: 'level', filterKey: 'all', activeOnly: false, supportOnly: false, value: 8 },
        { kind: 'quality', filterKey: 'support', activeOnly: false, supportOnly: true, value: 7 },
      ]);
    });

    it('parses Wave 6C PoE 2 Archon Crit, Crossbow Ammo/Reload, and Culling Threshold rules', () => {
      expect(
        parseModLine('Archon Buffs also grant 50% increased Critical Damage Bonus', 'Tree:Exhaust All Power', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'CritMultiplier',
          type: 'INC',
          value: 50,
          tags: [{ type: 'Condition', var: 'Archon' }],
        }),
      ]);
      expect(
        parseModLine('Archon Buffs also grant 30% increased Critical Hit Chance', 'Tree:Exhaust All Power', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'CritChance',
          type: 'INC',
          value: 30,
          tags: [{ type: 'Condition', var: 'Archon' }],
        }),
      ]);
      expect(parseModLine('Loads an additional bolt', 'Item:Weapon 1', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'CrossbowBoltCount', type: 'BASE', value: 1 }),
      ]);
      expect(
        parseModLine('30% chance when you Reload a Crossbow to be immediate', 'Tree:Efficient Loading', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'CrossbowInstantReloadChance', type: 'BASE', value: 30 }),
      ]);
      expect(
        parseModLine(
          "Bolts fired by Crossbow Attacks have 30% chance to not expend Ammunition if you've Reloaded Recently",
          'Tree:Reusable Ammunition',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'CrossbowNoConsumeAmmoChance',
          type: 'BASE',
          value: 30,
          tags: [{ type: 'Condition', var: 'ReloadedRecently' }],
        }),
      ]);
      expect(
        parseModLine(
          '40% increased Culling Strike Threshold against Rare or Unique Enemies',
          'Tree:Cull the Hordes',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'CullPercent',
          type: 'INC',
          value: 40,
          tags: [{ type: 'Condition', var: 'EnemyRareOrUnique' }],
        }),
      ]);
      expect(
        parseModLine('15% increased Duration of Elemental Ailments on Enemies', 'Item:Gloves', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'ElementalAilmentDuration', type: 'INC', value: 15 }),
      ]);
      expect(
        parseModLine('40% increased Area of Effect of Aftershocks you create yourself', 'Tree:Aftershocks', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'AftershockAreaOfEffect', type: 'INC', value: 40 }),
      ]);
    });

    it('parses Wave 6F high-frequency PoE 2 0.5 & wegame-cn item mods (Mage Legacy, Bonded Idols, Socketed Effect, Curse Gain, Exposure, Spirit MS)', () => {
      expect(
        parseModLine("All Mage's Legacies have 40% increased effect per duplicate Mage's Legacy you have", 'Item:Belt', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'MagesLegacyEffectPerDuplicate', type: 'BASE', value: 40 })]);
      expect(parseModLine('Legacy of Bismuth', 'Item:Belt', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'MagesLegacy:Bismuth', type: 'FLAG', value: true }),
      ]);
      expect(
        parseModLine('Idols socketed in this item gain the benefits of their Bonded modifiers', 'Item:Belt', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'IdolsGainBondedModifiers', type: 'FLAG', value: true })]);
      expect(parseModLine('98% increased effect of Socketed Augment Items', 'Item:Belt', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'SocketedItemsEffect', type: 'INC', value: 98 }),
      ]);
      expect(parseModLine('200% increased effect of Socketed Runes', 'Item:Weapon 1', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'SocketedRunesEffect', type: 'INC', value: 200 }),
      ]);
      expect(parseModLine('47% increased Effect of Suffixes', 'Item:Jewel', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'ItemSuffixEffect', type: 'INC', value: 47 }),
      ]);
      expect(parseModLine('27% increased Explicit Resistance Modifier magnitudes', 'Item:Ring 1', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'ExplicitResistanceModMagnitude', type: 'INC', value: 27 }),
      ]);
      expect(parseModLine('Reflects opposite Ring', 'Item:Ring 2', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'ReflectsOppositeRing', type: 'FLAG', value: true }),
      ]);
      expect(parseModLine('77% increased bonuses gained from Equipped Rings', 'Item:Belt', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'EquippedRingBonusEffect', type: 'INC', value: 77 }),
      ]);
      expect(
        parseModLine('Spell Hits Gain 28% of Damage as Extra Chaos Damage per Curse on target', 'Item:Weapon 1', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'DamageGainAsChaos',
          type: 'BASE',
          value: 28,
          tags: [{ type: 'Multiplier', var: 'CurseOnEnemy' }],
        }),
      ]);
      expect(
        parseModLine('Inflict Elemental Exposure on Hit, lowering Total Elemental Resistances by 60%', 'Item:Weapon 1', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'ElementalExposureOnHit', type: 'BASE', value: 60 })]);
      expect(
        parseModLine('1% increased Movement Speed per 15 Spirit, up to a maximum of 40%', 'Item:Boots', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'MovementSpeed',
          type: 'INC',
          value: 1,
          tags: [{ type: 'PerStat', stat: 'Spirit', div: 15, limit: 40 }],
        }),
      ]);
      expect(parseModLine('+10% of Armour also applies to Chaos Damage', 'Item:Body Armour', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'ArmourAppliesToChaosDamage', type: 'BASE', value: 10 }),
      ]);
      expect(
        parseModLine('You are considered on Low Life while at 91% of maximum Life or below instead', 'Item:Belt', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'LowLifePercentage', type: 'OVERRIDE', value: 91 })]);
      expect(
        parseModLine('Enemies take 19% increased Damage for each Elemental Ailment type among', 'Item:Amulet', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'EnemyDamageTaken',
          type: 'INC',
          value: 19,
          tags: [{ type: 'Multiplier', var: 'EnemyElementalAilmentCount' }],
        }),
      ]);
      // Wave 6G: poe2-regression-bugs semantic flags & mods
      expect(parseModLine('Grants 1 Rage on Hit', 'Item:Weapon 1', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'RageOnHit', type: 'BASE', value: 1 }),
      ]);
      expect(parseModLine('Cannot Leech Mana', 'Item:Gloves', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'CannotLeechMana', type: 'FLAG', value: true }),
      ]);
      expect(parseModLine('Maim on Critical Hit', 'Item:Weapon 1', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'MaimOnCrit', type: 'FLAG', value: true }),
      ]);
      expect(parseModLine("Can't use Body Armour", 'Item:Helmet', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'DisablesSlot:Body Armour', type: 'FLAG', value: true }),
      ]);
      expect(
        parseModLine('This item gains bonuses from Socketed Items as though it was a Body Armour', 'Item:Helmet', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'SocketedItemsAsBodyArmour', type: 'FLAG', value: true })]);
      expect(parseModLine('Your speed is unaffected by Slows', 'Item:Boots', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'ActionSpeedCannotBeReducedBelowBase', type: 'FLAG', value: true }),
      ]);
      expect(parseModLine('Attacks consume an Endurance Charge to Critically Hit', 'Item:Weapon 1', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'AttacksConsumeEnduranceChargeToCrit', type: 'FLAG', value: true }),
      ]);
      // Wave 6H: PoE 2 0_1/0_2/0_3 tree wording parity
      expect(parseModLine('20% increased Effect of Withered', 'Tree:44373', { game: 'poe2' })).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: 'WitherEffect', type: 'INC', value: 20 })]),
      );
      expect(
        parseModLine('50% increased Effect of Poison you inflict on targets that are not Poisoned', 'Tree:0_2', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'AilmentEffect',
          type: 'INC',
          value: 50,
          keywordFlags: KeywordFlag.Poison,
          tags: [{ type: 'ActorCondition', actor: 'enemy', var: 'Poisoned', neg: true }],
        }),
      ]);
      expect(
        parseModLine('1% increased Effect of Arcane Surge on you per 15 maximum Mana', 'Tree:0_2', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'ArcaneSurgeEffect',
          type: 'INC',
          value: 1,
          tags: [{ type: 'PerStat', stat: 'Mana', div: 15 }],
        }),
      ]);
      expect(parseModLine('15% increased effect of Sorcery Ward', 'Tree:0_2', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'SorceryWardEffect', type: 'INC', value: 15 }),
      ]);
      expect(parseModLine('25% increased Magnitude of Ailments you inflict against Marked Enemies', 'Tree:0_3', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'AilmentMagnitude',
          type: 'INC',
          value: 25,
          tags: [{ type: 'Condition', var: 'EnemyMarked' }],
        }),
      ]);
      // Wave 6I: Veil of the Night, Rathpith Globe, Presence Allies, Rare/Unique Attack Damage
      expect(parseModLine('You have no Elemental Resistances', 'Item:Helmet', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'ZeroElementalResistances', type: 'FLAG', value: true }),
      ]);
      expect(
        parseModLine('Non-Channelling Spells deal 10% increased Damage per 100 maximum Life', 'Item:Focus', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 10,
          tags: [
            { type: 'Condition', var: 'Channelling', neg: true },
            { type: 'PerStat', stat: 'Life', div: 100 },
          ],
        }),
      ]);
      expect(
        parseModLine('Non-Channelling Spells have 10% increased Critical Hit Chance per 100 maximum Life', 'Item:Focus', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'CritChance',
          type: 'INC',
          value: 10,
          tags: [
            { type: 'Condition', var: 'Channelling', neg: true },
            { type: 'PerStat', stat: 'Life', div: 100 },
          ],
        }),
      ]);
      expect(
        parseModLine('Allies in your Presence deal 12 to 24 additional Attack Lightning Damage', 'Item:Sceptre', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({ name: 'AllyLightningMin', type: 'BASE', value: 12 }),
        expect.objectContaining({ name: 'AllyLightningMax', type: 'BASE', value: 24 }),
      ]);
      expect(parseModLine('30% increased Attack Damage against Rare or Unique Enemies', 'Item:Ring', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Damage',
          type: 'INC',
          value: 30,
          tags: [{ type: 'Condition', var: 'EnemyRareOrUnique' }],
        }),
      ]);
      // Wave 6J: Unparsed PoE 2 5.2%-9.5% build item lines
      expect(parseModLine('Hits Break 37 Armour', 'Item:Weapon 1', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'ArmourBreakOnHit', type: 'BASE', value: 37 }),
      ]);
      expect(
        parseModLine('Inflicts Fire Exposure when this Weapon Fully Breaks Armour', 'Item:Weapon 1', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'InflictsFireExposureOnFullArmourBreak', type: 'FLAG', value: true })]);
      expect(
        parseModLine('Recover 3% of your maximum Life when an Enemy dies in your Presence', 'Item:Ring 2', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'LifeOnKillPercent', type: 'BASE', value: 3 })]);
      expect(parseModLine('Spells fire Projectiles in a circle', 'Item:Weapon 1', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'SpellProjectilesInCircle', type: 'FLAG', value: true }),
      ]);
      expect(
        parseModLine('Mana Recovery from Regeneration is also applied to Runic Ward', 'Item:Weapon 1', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'ManaRegenAppliesToRunicWard', type: 'FLAG', value: true })]);
      // Wave 6N: Watchtowers, Molten Carapace, Overheating Blow
      expect(
        parseModLine('Each Totem applies 2% increased Damage taken to Enemies in their Presence', 'Tree:5580', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'EnemyDamageTaken',
          type: 'INC',
          value: 2,
          tags: [{ type: 'Multiplier', var: 'TotemsSummoned' }],
        }),
      ]);
      expect(parseModLine('50% increased Armour while Ignited', 'Tree:51868', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Armour',
          type: 'INC',
          value: 50,
          tags: [{ type: 'Condition', var: 'Ignited' }],
        }),
      ]);
      expect(
        parseModLine(
          'Gain 25% of Physical Damage as Extra Fire Damage against Heavy Stunned Enemies',
          'Tree:42390',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'PhysicalDamageGainAsFire',
          type: 'BASE',
          value: 25,
          tags: [{ type: 'Condition', var: 'EnemyHeavyStunned' }],
        }),
      ]);
      // Wave 6O: PoE 2 custom-mod skill-prefixed Gain-as-Extra lines
      expect(
        parseModLine('*Supercharged Slam Gains 59% of damage as extra Fire damage', 'Custom Modifiers', { game: 'poe2' }),
      ).toEqual([]);
      expect(
        parseModLine('*Supercharged Slam gains 25% of Physical damage as extra Cold damage', 'Custom Modifiers', { game: 'poe2' }),
      ).toEqual([]);
      // Wave 7A: Shard-B tree rules (Consumed Charge Recently defence + Integrated Efficiency)
      expect(
        parseModLine("10% increased Armour if you've consumed an Endurance Charge Recently", 'Tree:41701', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'Armour',
          type: 'INC',
          value: 10,
          tags: [{ type: 'Condition', var: 'ConsumedEnduranceChargeRecently' }],
        }),
      ]);
      expect(
        parseModLine('Skills deal 20% increased Damage per Connected Red Support Gem', 'Tree:57819', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'SkillDamageIncreasedPerRedSupport',
          type: 'FLAG',
          value: 20,
        }),
      ]);
      expect(
        parseModLine('Skills have 6% increased Skill Speed per Connected Green Support Gem', 'Tree:57819', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'SkillSpeedIncreasedPerGreenSupport',
          type: 'FLAG',
          value: 6,
        }),
      ]);
      expect(
        parseModLine('Skills have 20% increased Critical Hit Chance per Connected Blue Support Gem', 'Tree:57819', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'SkillCritChanceIncreasedPerBlueSupport',
          type: 'FLAG',
          value: 20,
        }),
      ]);
      // Wave 7C: Smith of Kitava Body Armour grants (Dedication to Kitava, Flowing Metal, Heatproofing)
      expect(
        parseModLine('Body Armour grants +100% of Armour also applies to Chaos Damage', 'Tree:64962', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'ArmourAppliesToChaosDamage', type: 'BASE', value: 100 })]);
      expect(
        parseModLine('Body Armour grants +50% of Armour also applies to Elemental Damage', 'Tree:13772', { game: 'poe2' }),
      ).toEqual([expect.objectContaining({ name: 'ArmourAppliesToElementalDamage', type: 'BASE', value: 50 })]);
      expect(parseModLine('Body Armour grants Unaffected by Damaging Ailments', 'Tree:25438', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'UnaffectedByDamagingAilments', type: 'FLAG', value: true }),
      ]);
      // Wave 7D: Remaining PoE 2 Bonded rune modifiers (gated by allowBonded)
      expect(
        parseModLine('Bonded: 8% chance to gain an additional random Charge when you gain a Charge', 'Rune', { game: 'poe2' }),
      ).toEqual([]);
      expect(
        parseModLine('Bonded: 8% chance to gain an additional random Charge when you gain a Charge', 'Rune', { game: 'poe2',
          allowBonded: true,
        }),
      ).toEqual([expect.objectContaining({ name: 'AdditionalRandomChargeOnGainChance', type: 'BASE', value: 8 })]);
      expect(
        parseModLine('Bonded: Leeches 3% of maximum Life when you Cast a Spell', 'Rune', { game: 'poe2', allowBonded: true }),
      ).toEqual([expect.objectContaining({ name: 'LifeLeechOnSpellCastPct', type: 'BASE', value: 3 })]);
      expect(
        parseModLine('Bonded: 30% chance for Damage of Enemies Hitting you to be Unlucky', 'Rune', { game: 'poe2',
          allowBonded: true,
        }),
      ).toEqual([expect.objectContaining({ name: 'EnemyDamageUnluckyChance', type: 'BASE', value: 30 })]);
      expect(parseModLine('Bonded: 8% increased Guard gained', 'Rune', { game: 'poe2', allowBonded: true })).toEqual([
        expect.objectContaining({ name: 'GuardGained', type: 'INC', value: 8 }),
      ]);
      expect(
        parseModLine("Bonded: 20% increased Runic Ward Regeneration Rate if you've dealt a Critical Hit Recently", 'Rune', { game: 'poe2',
          allowBonded: true,
        }),
      ).toEqual([
        expect.objectContaining({
          name: 'WardRegen',
          type: 'INC',
          value: 20,
          tags: [{ type: 'Condition', var: 'CritRecently' }],
        }),
      ]);
      expect(
        parseModLine('Bonded: Temporary Minion Skills have +2 to Limit of Minions summoned', 'Rune', { game: 'poe2',
          allowBonded: true,
        }),
      ).toEqual([expect.objectContaining({ name: 'ActiveMinionLimit', type: 'BASE', value: 2 })]);
      // Wave 7E: Sacred Flow, Wyvern's Breath, Melting Flames, Controlled Chaos
      expect(parseModLine('+40 to Spirit for each of your empty Charm slots', 'Tree:16204', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'Spirit',
          type: 'BASE',
          value: 40,
          tags: [{ type: 'Multiplier', var: 'EmptyCharmSlot' }],
        }),
      ]);
      expect(
        parseModLine(
          '40% increased Elemental Ailment Application if you have Shapeshifted to an Animal form Recently',
          'Tree:35417',
          { game: 'poe2' },
        ),
      ).toEqual(['IgniteChance', 'FreezeChance', 'ShockChance'].map(name =>
        expect.objectContaining({
          name,
          type: 'INC',
          value: 40,
          tags: [{ type: 'Condition', var: 'ShapeshiftedToAnimalRecently' }],
        }),
      ));
      expect(
        parseModLine(
          'Enemies Ignited by you permanently take 1% increased Fire Damage for each second they have ever been Ignited by you, up to a maximum of 10%',
          'Tree:43939',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'EnemyFireDamageTaken',
          type: 'INC',
          value: 1,
          tags: [{ type: 'Multiplier', var: 'EnemyIgnitedSeconds', limit: 10, limitTotal: true }],
        }),
      ]);
      expect(parseModLine('Maximum Volatility is 30', 'Tree:30748', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'VolatilityMax', type: 'OVERRIDE', value: 30 }),
      ]);
      // Wave 7G: Top PoE 2 corpus combat/defence rules
      expect(parseModLine('Defend with 200% of Armour against Critical Hits', 'Tree:17029', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'ArmourAgainstCritPct', type: 'BASE', value: 200 }),
      ]);
      expect(parseModLine('Defend with 120% of Armour against Projectile Attacks', 'Tree:19236', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'ArmourAgainstProjectilePct', type: 'BASE', value: 120 }),
      ]);
      expect(parseModLine('Defend with 120% of Armour while not on Low Energy Shield', 'Tree:50062', { game: 'poe2' })).toEqual([
        expect.objectContaining({
          name: 'ArmourDefendPct',
          type: 'MAX',
          value: 120,
          tags: [{ type: 'Condition', var: 'LowEnergyShield', neg: true }],
        }),
      ]);
      expect(parseModLine('Immune to Hinder', 'Tree:55131', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'AvoidHinder', type: 'BASE', value: 100 }),
      ]);
      expect(parseModLine('Immune to Maim', 'Tree:55131', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'AvoidMaim', type: 'BASE', value: 100 }),
      ]);
      expect(
        parseModLine('10% less Damage taken of each Elemental Damage Type per matching Adaptation', 'Tree:58646', { game: 'poe2' }),
      ).toEqual([
        expect.objectContaining({
          name: 'ElementalDamageTaken',
          type: 'MORE',
          value: -10,
          tags: [{ type: 'Multiplier', var: 'Adaptation' }],
        }),
      ]);
      expect(
        parseModLine(
          '25% of Life Loss from Hits is prevented, then that much Life is lost over 4 seconds instead',
          'Tree:56162',
          { game: 'poe2' },
        ),
      ).toEqual([expect.objectContaining({ name: 'LifeLossFromHitsPreventedPct', type: 'BASE', value: 25 })]);
      expect(parseModLine('Skills gain a Base Life Cost equal to Base Mana Cost', 'Tree:8415', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'SkillsGainBaseLifeCostEqualToManaCost', type: 'FLAG', value: true }),
      ]);
      expect(
        parseModLine(
          'Gain additional Stun Threshold equal to 30% of Item Armour on Equipped Armour Items',
          'Tree:27950',
          { game: 'poe2' },
        ),
      ).toEqual([expect.objectContaining({ name: 'StunThresholdFromArmourPct', type: 'BASE', value: 30 })]);
      expect(parseModLine('Grants 1 additional Skill Slot', 'Item:1', { game: 'poe2' })).toEqual([
        expect.objectContaining({ name: 'AdditionalSkillSlots', type: 'BASE', value: 1 }),
      ]);
      // Wave 7H: Estra's Path
      expect(
        parseModLine(
          '+10% to Fire and Cold Resistances per Equipped Item with a Lightning Resistance Modifier',
          'Tree:EstrasPath',
          { game: 'poe2' },
        ),
      ).toEqual([
        expect.objectContaining({
          name: 'FireResist',
          type: 'BASE',
          value: 10,
          tags: [{ type: 'Multiplier', var: 'EquippedItemWithLightningResist' }],
        }),
        expect.objectContaining({
          name: 'ColdResist',
          type: 'BASE',
          value: 10,
          tags: [{ type: 'Multiplier', var: 'EquippedItemWithLightningResist' }],
        }),
      ]);
    });

    it('parses PoE 2 1.0 item/flask/charm/ward/divinity/infusion/deflect/limit/recoup/crit-immunity families', () => {
      const p2 = (line: string) => parseModLine(line, 'Item', { game: 'poe2' });

      // Limits & Crossbow / Weapon Utility
      expect(p2('Skills have +1 to Limit')).toEqual([
        expect.objectContaining({ name: 'SkillLimit', type: 'BASE', value: 1 }),
      ]);
      expect(p2('+2 to Limit for Elemental Skills')).toEqual([
        expect.objectContaining({ name: 'SkillLimit', type: 'BASE', value: 2 }),
      ]);
      expect(p2('Storm Skills have +1 to Limit')).toEqual([
        expect.objectContaining({
          name: 'SkillLimit',
          type: 'BASE',
          value: 1,
          tags: [{ type: 'SkillType', skillType: 'Storm' }],
        }),
      ]);
      expect(p2('Fissure Skills have +1 to Limit')).toEqual([
        expect.objectContaining({
          name: 'SkillLimit',
          type: 'BASE',
          value: 1,
          tags: [{ type: 'SkillType', skillType: 'Fissure' }],
        }),
      ]);
      expect(p2('+1 to Trap Limit')).toEqual([
        expect.objectContaining({ name: 'ActiveTrapLimit', type: 'BASE', value: 1, keywordFlags: KeywordFlag.Trap }),
      ]);
      expect(p2('Loads 2 additional bolts')).toEqual([
        expect.objectContaining({ name: 'CrossbowBoltCount', type: 'BASE', value: 2, flags: ModFlag.Crossbow }),
      ]);
      expect(p2('20% increased Weapon Swap Speed')).toEqual([
        expect.objectContaining({ name: 'WeaponSwapSpeed', type: 'INC', value: 20 }),
      ]);
      expect(p2('+4 to Level of Despair Skills')).toEqual([
        expect.objectContaining({ name: 'GemLevel:despair', type: 'BASE', value: 4 }),
      ]);

      // Runic Ward, Elemental Infusions, Divinity, Deflect/Parry, Rage
      expect(p2('Regenerate 15 Runic Ward per second')).toEqual([
        expect.objectContaining({ name: 'WardRegen', type: 'BASE', value: 15 }),
      ]);
      expect(p2('Recover 20 Runic Ward when you Block')).toEqual([
        expect.objectContaining({ name: 'WardOnBlock', type: 'BASE', value: 20 }),
      ]);
      expect(p2('20% of Life Recovery from Flasks also applies to Runic Ward')).toEqual([
        expect.objectContaining({ name: 'LifeFlaskRecoveryAppliesToWard', type: 'BASE', value: 20 }),
      ]);
      expect(p2('+1 to maximum number of Elemental Infusions')).toEqual([
        expect.objectContaining({ name: 'MaxElementalInfusions', type: 'BASE', value: 1 }),
      ]);
      expect(p2('Convert 100% of maximum Energy Shield to maximum Divinity')).toEqual([
        expect.objectContaining({ name: 'EsConvertToDivinity', type: 'BASE', value: 100 }),
      ]);
      expect(p2('Chance to Deflect is Lucky while on Low Life')).toEqual([
        expect.objectContaining({
          name: 'DeflectIsLucky',
          type: 'FLAG',
          value: true,
          tags: [{ type: 'Condition', var: 'LowLife' }],
        }),
      ]);
      expect(p2('Parried lasts for an additional +1 second')).toEqual([
        expect.objectContaining({ name: 'ParriedDebuffDuration', type: 'BASE', value: 1 }),
      ]);
      expect(p2('Engage applies Parried on Hit while in Off-hand')).toEqual([
        expect.objectContaining({
          name: 'EngageAppliesParriedOnHit',
          type: 'FLAG',
          value: true,
          tags: [{ type: 'Condition', var: 'OffHand' }],
        }),
      ]);
      expect(p2('25% increased effects of Rage')).toEqual([
        expect.objectContaining({ name: 'RageEffect', type: 'INC', value: 25 }),
      ]);
      expect(p2('20% reduced effect of Rage')).toEqual([
        expect.objectContaining({ name: 'RageEffect', type: 'INC', value: -20 }),
      ]);

      // Flask & Charm Modifiers
      expect(p2('Recover 8 Life when Used')).toEqual([
        expect.objectContaining({ name: 'FlaskLifeOnUse', type: 'BASE', value: 8 }),
      ]);
      expect(p2('23% increased Charges gained')).toEqual([
        expect.objectContaining({ name: 'FlaskChargesGained', type: 'INC', value: 23 }),
      ]);
      expect(p2('27% increased maximum Charges')).toEqual([
        expect.objectContaining({ name: 'FlaskCharges', type: 'INC', value: 27 }),
      ]);
      expect(p2('56% more Recovery if used while on Low Life')).toEqual([
        expect.objectContaining({
          name: 'FlaskLifeRecoveryLowLife',
          type: 'MORE',
          value: 56,
          tags: [{ type: 'Condition', var: 'LowLife' }],
        }),
      ]);
      expect(p2('65% increased Life Recovered')).toEqual([
        expect.objectContaining({ name: 'FlaskLifeRecovery', type: 'INC', value: 65 }),
      ]);
      expect(p2('22% of Recovery applied Instantly')).toEqual([
        expect.objectContaining({ name: 'FlaskInstantRecoveryPct', type: 'BASE', value: 22 }),
      ]);
      expect(p2('Gains 0.15 Charges per Second')).toEqual([
        expect.objectContaining({ name: 'FlaskChargesPerSec', type: 'BASE', value: 0.15 }),
      ]);
      expect(p2('Life Flask Effects are not removed when Unreserved Life is Filled')).toEqual([
        expect.objectContaining({ name: 'LifeFlaskEffectNotRemoved', type: 'FLAG', value: true }),
      ]);
      expect(p2('Charms use no Charges')).toEqual([
        expect.objectContaining({ name: 'CharmsUseNoCharges', type: 'FLAG', value: true }),
      ]);

      // Minion / Ally / Companion / Recoup / Ailment-Contribution / Crit-Immunity
      expect(p2('20% of your Base Life Regeneration is granted to Allies in your Presence')).toEqual([
        expect.objectContaining({ name: 'AllyLifeRegenFromPlayerBase', type: 'BASE', value: 20 }),
      ]);
      expect(p2('15% of damage Blocked is Recouped as Mana')).toEqual([
        expect.objectContaining({ name: 'BlockedDamageRecoupedAsMana', type: 'BASE', value: 15 }),
      ]);
      expect(p2("5% of Damage from Hits is taken from your Spectres' Life before you")).toEqual([
        expect.objectContaining({ name: 'DamageTakenFromSpectreBeforeLife', type: 'BASE', value: 5 }),
      ]);
      expect(p2("12% of Damage from Deflected Hits is taken from Damageable Companion's Life before you")).toEqual([
        expect.objectContaining({ name: 'DamageTakenFromCompanionBeforeLife', type: 'BASE', value: 12 }),
      ]);
      expect(p2('All Damage from Hits Contributes to Chill Magnitude')).toEqual([
        expect.objectContaining({ name: 'AllDamageContributesToChill', type: 'FLAG', value: true }),
      ]);
      expect(p2('All Damage from Hits Contributes to Freeze Buildup')).toEqual([
        expect.objectContaining({ name: 'AllDamageContributesToFreeze', type: 'FLAG', value: true }),
      ]);
      expect(p2('All Damage from Hits Contributes to Shock Chance')).toEqual([
        expect.objectContaining({ name: 'AllDamageContributesToShock', type: 'FLAG', value: true }),
      ]);
      expect(p2('Minions Break Armour equal to 2% of Physical damage dealt')).toEqual([
        expect.objectContaining({
          name: 'MinionBreakArmourFromPhysPct',
          type: 'BASE',
          value: 2,
          keywordFlags: KeywordFlag.Minion,
        }),
      ]);
      expect(p2('Leech Mana 20% slower')).toEqual([
        expect.objectContaining({ name: 'ManaLeechRate', type: 'INC', value: -20 }),
      ]);
      expect(p2('You have no Critical Damage Bonus')).toEqual([
        expect.objectContaining({ name: 'NoCritExtraDamage', type: 'FLAG', value: true }),
      ]);
      expect(p2('Take no Extra Damage from Critical Hits')).toEqual([
        expect.objectContaining({ name: 'NoExtraDamageFromCrits', type: 'FLAG', value: true }),
        expect.objectContaining({ name: 'ReduceCritExtraDamage', type: 'BASE', value: 100 }),
      ]);
      expect(p2('Enemies in your Presence have no Elemental Resistances')).toEqual([
        expect.objectContaining({ name: 'EnemyFireResist', type: 'OVERRIDE', value: 0, target: 'enemy' }),
        expect.objectContaining({ name: 'EnemyColdResist', type: 'OVERRIDE', value: 0, target: 'enemy' }),
        expect.objectContaining({ name: 'EnemyLightningResist', type: 'OVERRIDE', value: 0, target: 'enemy' }),
      ]);
    });
  });
});

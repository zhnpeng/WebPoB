import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';
import type { GameId } from '@webpob/core';
import {
  createEmptyBuild,
  hydrateCompactTree,
  registerBaseItems,
  registerClusterNotables,
  registerGemsData,
  registerPoe2SpectresData,
  registerTreeData,
  registerUniques,
} from '@webpob/data';
import {
  buildPassiveNodeNameMap,
  localizeBreakdownSource,
  resolveBreakdownSourceTarget,
  type BreakdownSourceContext,
} from './breakdownSourceLabel';

const calcDir = fileURLToPath(new URL('../../../../packages/calc/src/', import.meta.url));
const dataDir = fileURLToPath(new URL('../../public/data/', import.meta.url));
const locales = ['zh-CN', 'zh-TW'] as const;
const universal = /\b(?:Boss|DPS|EHP|DoT|PoE[12]?|Lv|II|III|IV)\b/g;
const rawEnglish = /[A-Za-z]{2,}/;
const poeMarkup = /\[[^\]|]+\|[^\]]+\]/;

function* calcFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* calcFiles(path);
    else if (/\.ts$/.test(entry.name) && !/\.(?:test|spec|d)\.ts$/.test(entry.name)) yield path;
  }
}

function collectLiteralSources() {
  const sources = new Map<string, { source: string; location: string; game?: GameId }>();
  for (const path of calcFiles(calcDir)) {
    const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    const name = relative(calcDir, path);
    const domain = name.split(/[\\/]/)[0];
    const game = domain === 'poe1' || domain === 'poe2' ? domain : undefined;
    const varDecls = new Map<string, ts.Expression>();
    const collectVars = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        varDecls.set(node.name.text, node.initializer);
      }
      ts.forEachChild(node, collectVars);
    };
    collectVars(file);
    const extractLiterals = (expr: ts.Expression, depth = 0): string[] => {
      if (depth > 4) return [];
      if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return [expr.text];
      if (ts.isParenthesizedExpression(expr)) return extractLiterals(expr.expression, depth + 1);
      if (ts.isConditionalExpression(expr)) {
        return [...extractLiterals(expr.whenTrue, depth + 1), ...extractLiterals(expr.whenFalse, depth + 1)];
      }
      if (
        ts.isBinaryExpression(expr) &&
        (expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
          expr.operatorToken.kind === ts.SyntaxKind.BarBarToken)
      ) {
        return [...extractLiterals(expr.left, depth + 1), ...extractLiterals(expr.right, depth + 1)];
      }
      if (ts.isIdentifier(expr) && varDecls.has(expr.text)) {
        return extractLiterals(varDecls.get(expr.text)!, depth + 1);
      }
      return [];
    };
    const visit = (node: ts.Node) => {
      let expr: ts.Expression | undefined;
      if (
        ts.isPropertyAssignment(node) &&
        (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
        node.name.text === 'source'
      ) {
        expr = node.initializer;
      } else if (ts.isShorthandPropertyAssignment(node) && node.name.text === 'source' && varDecls.has('source')) {
        expr = varDecls.get('source');
      }
      if (expr) {
        const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
        for (const text of extractLiterals(expr)) {
          // Internal breakdown routing tags (`calcOffence.ts:3850` `'mine'|'skill'|'twoHand'|'weapon'`) are never displayed as provenance labels.
          if (text === 'mine' || text === 'skill' || text === 'twoHand' || text === 'weapon') continue;
          const key = `${game ?? 'shared'}:${text}`;
          if (!sources.has(key)) sources.set(key, { source: text, location: `${name}:${line + 1}`, game });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return [...sources.values()];
}

const literalSources = collectLiteralSources();

function findLeaks(source: string, location: string, game?: GameId, context?: BreakdownSourceContext) {
  return locales.flatMap((locale) => {
    const localized = localizeBreakdownSource(source, locale, game, context);
    return (!source.trim() || localized.trim()) && !rawEnglish.test(localized.replace(universal, '')) && !poeMarkup.test(localized)
      ? []
      : [`${location} [${locale}] ${source} → ${localized}`];
  });
}

function readData<T>(name: string): T {
  return JSON.parse(readFileSync(join(dataDir, name), 'utf8')) as T;
}

function hydrateGame(game: GameId, version: string): BreakdownSourceContext {
  const tree = hydrateCompactTree(readData(`${game}-tree-${version}.json`));
  registerTreeData(tree);
  registerBaseItems(readData(`${game}-bases.json`));
  registerGemsData(game, readData(`${game}-gems.json`));
  registerUniques(readData(`${game}-uniques.json`));
  return { build: createEmptyBuild(game), tree, nodeNameMap: buildPassiveNodeNameMap(tree) };
}

// Mirror the source and sourceId construction in applyEmbankmentAuras, including
// gems whose condition is attached to individual level entries.
const totems = readData<{ gems: { id: string; en: string; zh: string; zhTw: string }[] }>('poe2-gems.json')
  .gems.filter(gem => JSON.stringify(gem).includes('"StrategicEmbankments"'));

function checkDynamicSources(context?: BreakdownSourceContext) {
  expect(totems.length).toBeGreaterThanOrEqual(7);
  for (const gem of totems) {
    const sourceId = 'mech:poe2.embankment:' + gem.id;
    for (const source of ['Embankment: ' + gem.en, `Embankment (${gem.en})`, `Embankment: [${gem.id}|${gem.en}]`]) {
      expect(findLeaks(source, sourceId, 'poe2', context)).toEqual([]);
      for (const locale of locales) {
        const text = localizeBreakdownSource(source, locale, 'poe2', context);
        expect(text, sourceId).toContain(locale === 'zh-CN' ? '壁垒光环' : '陣地光環');
        expect(text, sourceId).toContain(locale === 'zh-CN' ? gem.zh : gem.zhTw);
      }
    }
  }
  for (const source of [
    'Lucid Dreaming', 'Ascendancy: Lucid Dreaming', 'Power Charges (3)', 'Affliction Charges (2)',
    'Inner Conviction', 'Resonating Shrine', 'Life Gained as Extra Runic Ward', 'Berserk',
    "Support Buff: Styrn's Mountain", 'Offering support effect', 'Triggered Offerings affect you',
  ]) expect(findLeaks(source, 'dynamic', 'poe2', context)).toEqual([]);
  expect(resolveBreakdownSourceTarget('Item (Gloves): Dancing Dervish', undefined, context))
    .toEqual({ kind: 'items', slot: 'Gloves' });
  expect(resolveBreakdownSourceTarget('Lucid Dreaming', 52395, context)).toEqual({ kind: 'tree', nodeId: 52395 });
  if (context) expect(resolveBreakdownSourceTarget('Ascendancy: Lucid Dreaming', undefined, context))
    .toEqual({ kind: 'tree', nodeId: 52395 });
}

it('localizes dynamic sources before the catalogs load', () => checkDynamicSources());

it('localizes every literal source before the data catalogs are hydrated', () => {
  expect(literalSources.length).toBeGreaterThan(100);
  expect(literalSources.flatMap(({ source, location }) => findLeaks(source, location))).toEqual([]);
});

// Instantiated calculator templates exercise each formatting family with its real argument shape.
const templateSources = [
  ['poe1', 'Arc (3 Remaining Chains)'],
  ['poe1', 'Arc (Cast on Frostbolt)'],
  ['poe1', 'Arc (Second Form Lv/Qual)'],
  ['poe1', 'Arc Ailment Multiplier'],
  ['poe1', 'Arc DoT Multiplier'],
  ['poe1', 'Arc Stage/Skill Multiplier'],
  ['poe1', 'Arc Quality'],
  ['poe1', 'Earthquake (Aftershock)'],
  ['poe2', 'Tempest Flurry (Fourth Strike)'],
  ['poe1', 'Molten Strike of the Zenith (Magma Balls (5th attack))'],
  ['poe1', 'Skill: Eye of Winter (Distance Ramp)'],
  ['poe1', 'Skill: Arc (Spiritual Aid)'],
  ['poe1', 'Skill: Arc (Spiritual Command)'],
  ['poe1', 'Skill: Arc (ES Recovery Rate)'],
  ['poe1', 'Skill: Arc (Life Recovery Rate)'],
  ['poe1', "Skill: Arc (Zealot's Oath)"],
  ['poe1', 'Item (Amulet): The Untouched Soul (Reserved Life)'],
  ['poe1', 'Flask (Flask 1): The Wise Oak (Massive Shrine)'],
  ['poe1', 'Item (Body Armour): The Iron Fortress (Movement Penalty)'],
  ['poe1', 'Item (Body Armour): The Iron Fortress (Quality Enchant)'],
  ['poe1', "Skill: Arc (Wilma's Requital)"],
  ['poe1', 'Skill: Arc (Base Time)'],
  ['poe1', 'Skill: Arc (Action Speed)'],
  ['poe1', 'Skill: Arc (Enemy Res)'],
  ['poe1', 'Skill: Arc (Enemy)'],
  ['poe1', 'Skill: Arc (Main Hand)'],
  ['poe1', 'Skill: Arc (Off Hand)'],
  ['poe1', 'Skill: Arc (Skill Attack Time)'],
  ['poe1', 'Skill: Arc (Strength 20)'],
  ['poe1', 'Skill: Arc (Precision Aura Effect)'],
  ['poe1', 'Skill: Arc [Enemy Taken]'],
  ['poe1', 'Skill: Arc [Poison Magnitude]'],
  ['poe1', 'Skill: Arc [Phys → Fire]'],
  ['poe1', 'Skill: Arc [Extra Chaos]'],
  ['poe1', 'Skill: Arc [Lightning]'],
  ['poe1', 'Skill: Bone Offering Buff/Offering effect'],
  ['poe1', 'Timeless Jewel (Militant Faith 15537, Dominus) (40 Devotion)'],
  ['poe1', 'Timeless Jewel (Militant Faith 15537, Dominus) [LUT]'],
  ['poe2', 'Withered (10)'],
  ['poe2', 'Festering Wounds (4)'],
  ['poe2', 'Base (Energy Shield)'],
  ['poe1', 'Base (Life)'],
  ['poe1', 'Base (Mana)'],
  ['poe1', 'Strength (50)'],
  ['poe1', 'Dexterity (50)'],
  ['poe1', 'Intelligence (50)'],
  ['poe1', 'Iron Grip (Strength 100)'],
  ['poe1', 'Iron Will (Strength 100)'],
  ['poe1', 'Righteous Providence (min Str/Int = 40)'],
  ['poe1', 'Unstoppable Hero (4 Fortification)'],
  ['poe1', 'Fire Exposure'],
  ['poe1', 'Cold Exposure'],
  ['poe1', 'Lightning Exposure'],
  ['poe1', 'Elemental Hit (3 Elemental Ailments)'],
  ['poe1', 'Normalize Main Exposure (Arc)'],
  ['poe2', 'Normalize Exposure (Fire Exposure)'],
  ['poe2', 'Normalize Exposure (Aura/Buff: Conductivity)'],
  ['poe2', 'Pact of Ghorr (8 Fleshrend)'],
  ['poe1', 'Snipe (4 stages)'],
  ['poe1', 'Wintertide Brand Quality (7 Stages)'],
  ['poe1', 'Debuff: Aspect of the Spider (3 Webs)'],
  ['poe2', 'PoE2 Curse Scaling (Temporal Chains)'],
  ['poe2', 'Sigil of Power (Lv.20 Stage 3 Scaling)'],
  ['poe1', 'Skill: Frost Shield (3 stages)'],
  ['poe1', 'Skill: Sigil of Power (2 stages)'],
  ['poe2', 'Power Charge Scaling (4)'],
  ['poe2', 'Frenzy Charge Scaling (4)'],
  ['poe2', 'Endurance Charge Scaling (4)'],
  ['poe2', 'Attribute Stacking (Intelligence 200)'],
  ['poe1', 'Unique: Replica Heatshiver (34.5% Shock)'],
  ['poe1', 'Grand Spectrum (1234) x3'],
  ['poe1', "Lioneye's Fall (1234) -> Bow (Strength)"],
  ['poe1', "Lioneye's Fall (1234) negate Strength"],
  ['poe1', 'Might of the Meek (1234): Might of the Meek'],
  ['poe1', 'Split Personality (1234, dist=12)'],
  ['poe1', 'The Light of Meaning (1234): The Light of Meaning'],
  ['poe1', "Warrior's Tale: Tattoo of the Rongokurai Warrior"],
  ['poe1', "Warrior's Tale (1234): Tattoo 5678"],
  ['poe1', 'Herald of Agony (40 Virulence)'],
  ['poe2', 'Scavenged Plating (4 stacks)'],
  ['poe2', 'Wind Dancer (4 stages)'],
  ['poe2', 'Withering Presence (9 Withered)'],
  ['poe1', 'Hit Confirmation (98.5% Hit Chance)'],
  ['poe1', 'Mine Throw Count (6 Mines)'],
  ['poe2', 'Berserk (Rage Effect +25%)'],
  ['poe2', 'Delirious (10%)'],
  ['poe1', 'Echoes of Creation (4 Warcries)'],
  ['poe1', 'Minion Damage Applies to Player (150%)'],
  ['poe1', 'Overexertion (5 Exerting Warcries)'],
  ['poe1', 'Rallying Cry (Exerted, 4 Allies)'],
  ['poe2', 'Minion: Non-damaging skill (Skill: Guard)'],
  ['poe2', 'Monster Skill: Melee'],
  ['poe2', 'Monster: Skeletal Frost Mage'],
  ['poe1', 'Minion: Viper Strike'],
  ['poe2', 'Party (Aura): Precision'],
  ['poe2', "Predator's Mark (Pounce Q20)"],
  ['poe1', 'Affliction Charges (5)'],
  ['poe1', 'Corrupted Items Equipped (7)'],
  ['poe1', 'Crave the Slaughter (30 Rage)'],
  ['poe1', 'Endurance Charges (5)'],
  ['poe1', 'Frenzy Charges (5)'],
  ['poe1', 'Power Charges (5)'],
  ['poe2', 'Incision (5)'],
  ['poe1', 'Inner Conviction (5 Power Charges)'],
  ['poe1', 'Polymath (8 Masteries)'],
  ['poe2', 'Rage (40)'],
  ['poe2', 'Tailwind (8)'],
  ['poe1', 'Support: Invert the Rules (Lv.20)'],
  ['poe2', 'Support: Rage (Lv.20, >=10 Rage)'],
  ['poe1', 'Healthy Mind (1234) -> Mana (Life)'],
  ['poe1', 'Healthy Mind (1234) negate Life (Life)'],
  ['poe1', 'Fireborn (1234) negate PhysicalDamage (Physical Damage)'],
  ['poe1', 'Iron Will (1234: Militant Faith)'],
  ['poe1', 'Override (1234): Tattoo of the Rongokurai Warrior (4 Rongokurai Tattoos)'],
  ['poe1', 'Override (1234): Tattoo of the Kitava Warrior (5 Total Tattoos)'],
  ['poe1', 'Override (1234): Tattoo of the Kitava Warrior (5 Journey Tattoo of the Body)'],
  ['poe1', 'Warcry: Seismic Cry'],
  ['poe1', 'Warcry Quality: Seismic Cry'],
  ['poe2', 'Meta: Elemental Invocation'],
  ['poe1', 'Elemental Relic: Anger'],
  ['poe1', "General's Cry (Lv.20)"],
  ['poe1', 'Righteous Fire (Lv.20)'],
  ['poe1', 'Righteous Fire of Arcane Devotion (Lv.20)'],
  ['poe2', 'Hollow Form Clones (×4)'],
  ['poe2', 'Skill: Berserk (Lv.20)'],
  ['poe1', 'Support: Bonechill (Helmet Lv.20)'],
  ['poe1', 'Support Buff: Bonechill'],
  ['poe2', 'Skill Base Attack Speed: Pounce'],
  ['poe2', 'Trigger Rate: Elemental Invocation'],
  ['poe1', 'Item (Body Armour): The Iron Fortress'],
  ['poe1', 'Item:Body Armour:The Iron Fortress'],
  ['poe1', 'Level 90'],
  ['poe1', 'Class: Marauder'],
  ['poe1', 'Config: 500'],
  ['poe1', '1000 − 500'],
  ['poe1', 'Parent: AllyPhysicalMin'],
  ['poe2', 'Spectre: Screech (Primal Thunderbird)'],
  ['poe1', 'Tree: Iron Grip'],
  ['poe2', 'Soul Eater (10 stacks)'],
  ['poe1', 'Soul Eater (45 stacks)'],
  ['poe2', 'Shield Block Override'],
  ['poe1', 'Determined Survivor (Shield Block Override)'],
  ['poe1', 'Aura/Buff: Defiance Banner (Rallying Icon)'],
  ['poe2', 'Aura/Buff: Defiance Banner (Rallying Icon)'],
  ['poe2', 'Focus Effect (-50% Focus: Antler Focus)'],
  ['poe2', "Prospero's Coin: Hulking Form"],
  ['poe2', 'Body Armour: The Iron Fortress'],
  ['poe1', 'Necromantic Aegis (Shield): The Iron Fortress'],
  ['poe1', 'Custom Modifiers (Allocates Iron Grip)'],
] as const;

describe('with official source catalogs', () => {
  const contexts = new Map<GameId, BreakdownSourceContext>();

  beforeAll(() => {
    contexts.set('poe1', hydrateGame('poe1', '3_30'));
    contexts.set('poe2', hydrateGame('poe2', '1_0'));
    registerClusterNotables(readData('poe1-clusters.json'));
    registerPoe2SpectresData(readData('poe2-spectres.json'));
  });

  it('localizes dynamic sources after hydration with and without a tree', () => {
    checkDynamicSources();
    checkDynamicSources(contexts.get('poe2'));
  });

  it('localizes every literal source with and without the matching tree context', () => {
    const failures = literalSources.flatMap(({ source, location, game }) => {
      const games = game ? [game] : (['poe1', 'poe2'] as const);
      return [
        ...findLeaks(source, `${location} without context`),
        ...games.flatMap(game => findLeaks(source, `${location} with ${game} context`, game, contexts.get(game))),
      ];
    });
    expect(failures).toEqual([]);
  });

  it.each(templateSources)('localizes %s template %s', (game, source) => {
    const context = contexts.get(game);
    expect(findLeaks(source, 'template', game, context)).toEqual([]);
    expect(localizeBreakdownSource(source, 'en', game, context)).toBe(source);
  });

  it('localizes PoE 2 Soul Eater, Shield Block Override, and Rallying Icon with official CJK terms', () => {
    const poe2Ctx = contexts.get('poe2');
    const poe1Ctx = contexts.get('poe1');
    expect(localizeBreakdownSource('Soul Eater (10 stacks)', 'zh-CN', 'poe2', poe2Ctx)).toBe('噬魂者 (10 层)');
    expect(localizeBreakdownSource('Soul Eater (10 stacks)', 'zh-TW', 'poe2', poe2Ctx)).toBe('噬魂者 (10 層)');
    expect(localizeBreakdownSource('Shield Block Override', 'zh-CN', 'poe2', poe2Ctx)).toBe('盾牌格挡率覆盖');
    expect(localizeBreakdownSource('Shield Block Override', 'zh-TW', 'poe2', poe2Ctx)).toBe('盾牌格擋率覆蓋');
    expect(localizeBreakdownSource('Determined Survivor (Shield Block Override)', 'zh-CN', 'poe1', poe1Ctx)).toBe(
      '坚毅求存 (盾牌格挡率覆盖)',
    );
    expect(localizeBreakdownSource('Aura/Buff: Defiance Banner (Rallying Icon)', 'zh-CN', 'poe1', poe1Ctx)).toBe(
      '光环/增益: 抗争之旗 (集结之兆)',
    );
    expect(localizeBreakdownSource('Aura/Buff: Defiance Banner (Rallying Icon)', 'zh-CN', 'poe2', poe2Ctx)).toBe(
      '光环/增益: 抗争战旗 (奋发的偶像)',
    );
  });
});

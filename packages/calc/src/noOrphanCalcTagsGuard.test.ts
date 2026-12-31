import { readdirSync, readFileSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { beforeAll, expect, it } from 'vitest';
import type { CompiledGemMod, GemDefinition, Mod, ModTag } from '@webpob/core';
import { getGemsForGame, getRuleset, registerGemsData, setRegisteredGems, type CompactGemsPayload } from '@webpob/data';
import { applyModTagEval, evaluateModTags, SUPPORTED_MOD_TAG_TYPES, type ModEvalContext } from './modTagEval.js';

const sourceRoot = fileURLToPath(new URL('./', import.meta.url));
const statTags = new Set(['PerStat', 'PercentStat', 'StatThreshold']);

function unwrap(expression: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) ||
    ts.isTypeAssertionExpression(expression) || ts.isSatisfiesExpression(expression)) {
    expression = expression.expression;
  }
  return expression;
}

function propertyName(name: ts.PropertyName): string | undefined {
  return ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : undefined;
}

function property(object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  const match = object.properties.find((member): member is ts.PropertyAssignment =>
    ts.isPropertyAssignment(member) && propertyName(member.name) === name);
  return match && unwrap(match.initializer);
}

function join(left: string[], right: string[]): string[] {
  return left.flatMap(prefix => right.map(suffix => prefix + suffix));
}

function constrainedSetNames(value: ts.Identifier, checker: ts.TypeChecker): string[] {
  const declaration = checker.getSymbolAtLocation(value)?.valueDeclaration;
  if (!declaration || !ts.isVariableDeclaration(declaration)) return [];
  const loop = declaration.parent.parent;
  if (!ts.isForOfStatement(loop)) return [];
  if (ts.isArrayLiteralExpression(loop.expression)) {
    const elements = [...loop.expression.elements];
    return elements.every(ts.isStringLiteralLike) ? elements.map(element => element.text) : [];
  }
  if (!ts.isIdentifier(loop.expression)) return [];
  const iterable = checker.getSymbolAtLocation(loop.expression);
  if (!iterable) return [];
  const names: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIfStatement(node) && ts.isBlock(node.thenStatement)) {
      const condition = node.expression;
      const test = ts.isBinaryExpression(condition) && condition.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
        ? condition.right : condition;
      if (ts.isCallExpression(test) && ts.isPropertyAccessExpression(test.expression) &&
          test.expression.name.text === 'test' && ts.isRegularExpressionLiteral(test.expression.expression)) {
        // Resolve finite regex alternatives that constrain the values inserted into the producer's set.
        const alternatives = /^\/\^([\w ]*)\(\?:([\w |]+)\)([\w ]*)\$\/$/.exec(test.expression.expression.text);
        const tested = test.arguments[0]?.getText();
        const addsTestedValue = node.thenStatement.statements.some(statement => {
          if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return false;
          const call = statement.expression;
          return ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === 'add' &&
            checker.getSymbolAtLocation(call.expression.expression) === iterable && call.arguments[0]?.getText() === tested;
        });
        if (alternatives && tested && addsTestedValue) {
          for (const part of alternatives[2]!.split('|')) names.push(alternatives[1]! + part + alternatives[3]!);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(loop.getSourceFile());
  return names;
}

function producerNames(expression: ts.Expression, checker: ts.TypeChecker): string[] {
  const value = unwrap(expression);
  if (ts.isStringLiteralLike(value)) return [value.text];
  if (ts.isTemplateExpression(value)) {
    return value.templateSpans.reduce((prefixes, span) =>
      join(join(prefixes, producerNames(span.expression, checker)), [span.literal.text]), [value.head.text]);
  }
  if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return join(producerNames(value.left, checker), producerNames(value.right, checker));
  }
  const type = checker.getTypeAtLocation(value);
  const alternatives = type.isUnion() ? type.types : [type];
  // A broad string from config or an unbounded template cannot prove a particular stat is written.
  if (alternatives.every(alternative => alternative.isStringLiteral() || alternative.isNumberLiteral())) {
    return alternatives.map(alternative => String((alternative as ts.LiteralType).value));
  }
  return ts.isIdentifier(value) ? constrainedSetNames(value, checker) : [];
}

const modTypes = new Set(['BASE', 'INC', 'MORE', 'FLAG', 'OVERRIDE', 'LIST', 'MAX']);

function discoverCalcProducers() {
  const sources = readdirSync(sourceRoot, { recursive: true, encoding: 'utf8' })
    .filter(name => name.endsWith('.ts') && !/\.(?:test|spec)\.ts$/.test(name))
    .map(name => sourceRoot + name);
  const options: ts.CompilerOptions = {
    types: [],
    target: ts.ScriptTarget.ESNext,
    lib: ['lib.es2022.d.ts'],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    baseUrl: fileURLToPath(new URL('../../../', import.meta.url)),
    paths: { '@webpob/*': ['packages/*/src/index.ts'] },
  };
  const program = ts.createProgram(sources, options, ts.createCompilerHost(options, true));
  const checker = program.getTypeChecker();
  const scope = () => ({
    stats: new Set<string>(), produced: new Set<string>(), conditions: new Set<string>(),
    multipliers: new Set<string>(), consumers: new Map<string, string[]>(),
  });
  const shared = scope();
  const poe1Producers = scope();
  const poe2Producers = scope();
  const socketPrefixes = new Set<string>();
  const skillStageSuffixes = { ordinary: new Set<string>(), lowercaseOf: new Set<string>() };
  const collectNames = (expression: ts.Expression, into: Set<string>) => {
    for (const name of producerNames(expression, checker)) into.add(name);
  };
  const collectRecord = (expression: ts.Expression, into: Set<string>) => {
    const value = unwrap(expression);
    if (!ts.isObjectLiteralExpression(value)) return;
    for (const member of value.properties) {
      if (ts.isPropertyAssignment(member) || ts.isShorthandPropertyAssignment(member)) {
        const name = propertyName(member.name);
        if (name !== undefined) into.add(name);
        else if (ts.isComputedPropertyName(member.name)) collectNames(member.name.expression, into);
      }
    }
  };

  for (const fileName of sources) {
    const source = program.getSourceFile(fileName)!;
    const domain = relative(sourceRoot, fileName).split(sep)[0];
    const { stats, produced, conditions, multipliers, consumers } =
      domain === 'poe1' ? poe1Producers : domain === 'poe2' ? poe2Producers : shared;
    const visit = (node: ts.Node, resolver?: string) => {
      if (ts.isFunctionDeclaration(node)) resolver = node.name?.text;
      if (ts.isObjectLiteralExpression(node)) {
        const type = property(node, 'type');
        const name = property(node, 'name');
        if (name && type && producerNames(type, checker).some(value => modTypes.has(value))) collectNames(name, produced);
        const stat = property(node, 'stat');
        if (type && stat && ts.isStringLiteralLike(type) && statTags.has(type.text) && ts.isStringLiteralLike(stat)) {
          const line = source.getLineAndCharacterOfPosition(stat.getStart(source)).line + 1;
          const location = relative(sourceRoot, source.fileName) + ':' + line;
          consumers.set(stat.text, [...(consumers.get(stat.text) ?? []), location]);
        }
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'mkMod' &&
          node.arguments[0] && node.arguments[1] && producerNames(node.arguments[1], checker).some(type => modTypes.has(type))) {
        collectNames(node.arguments[0], produced);
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.arguments[0]) {
        const argument = unwrap(node.arguments[0]);
        if (node.expression.name.text === 'setCondition') collectNames(argument, conditions);
        if (node.expression.name.text === 'setStat') collectNames(argument, stats);
        if (node.expression.name.text === 'setMultiplier') {
          collectNames(argument, multipliers);
          // setupConfigAndCharges iterates socketColorBySlot, keyed by equipment slot.
          if (fileName === sourceRoot + 'setupConfigAndCharges.ts' && ts.isTemplateExpression(argument) &&
              argument.templateSpans.length === 1 && argument.templateSpans[0]?.expression.getText() === 'slotKey' &&
              !argument.templateSpans[0].literal.text) socketPrefixes.add(argument.head.text);
          // Offence setup constructs stage names from each skill that declares a stage cap.
          if (fileName === sourceRoot + 'calcOffence.ts' && ts.isTemplateExpression(argument) &&
              argument.head.text === '' && argument.templateSpans.length === 1) {
            const [span] = argument.templateSpans;
            if (span && ts.isIdentifier(span.expression)) {
              if (span.expression.text === 'noSpaceSkill') skillStageSuffixes.ordinary.add(span.literal.text);
              if (span.expression.text === 'lcOfSkill') skillStageSuffixes.lowercaseOf.add(span.literal.text);
            }
          }
        }
        if (node.expression.name.text === 'setEvalContext' && ts.isObjectLiteralExpression(argument)) {
          const conditionRecord = property(argument, 'conditions');
          if (conditionRecord) collectRecord(conditionRecord, conditions);
          const statRecord = property(argument, 'stats');
          const multiplierRecord = property(argument, 'multipliers');
          if (statRecord) collectRecord(statRecord, stats);
          if (multiplierRecord) collectRecord(multiplierRecord, multipliers);
        }
      }
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
          node.name.text === 'STAT_ALIASES' && node.initializer) {
        collectRecord(node.initializer, produced);
      }
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
          ts.isIdentifier(node.left)) {
        if (resolver === 'resolveMultiplierValue' && node.left.text === 'varName') collectNames(node.right, multipliers);
        if (resolver === 'evalSingleConditionVar' && node.left.text === 'varExpr') collectNames(node.right, conditions);
      }
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const target = node.left;
        if (ts.isPropertyAccessExpression(target) && target.name.text === 'stats') collectRecord(node.right, stats);
        if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
          const record = target.expression;
          if (ts.isPropertyAccessExpression(record) && ['stats', 'multipliers', 'conditions'].includes(record.name.text)) {
            const into = record.name.text === 'stats' ? stats : record.name.text === 'conditions' ? conditions : multipliers;
            if (ts.isPropertyAccessExpression(target)) into.add(target.name.text);
            else collectNames(target.argumentExpression, into);
          }
        }
      }
      ts.forEachChild(node, child => visit(child, resolver));
    };
    visit(source);
  }

  for (const game of [poe1Producers, poe2Producers]) {
    for (const stat of shared.stats) game.stats.add(stat);
    for (const name of shared.produced) game.produced.add(name);
    for (const name of shared.conditions) game.conditions.add(name);
    for (const name of shared.multipliers) game.multipliers.add(name);
    for (const stat of game.stats) game.produced.add(stat);
    for (const name of game.produced) {
      if (name.startsWith('Multiplier:')) game.multipliers.add(name.slice('Multiplier:'.length));
      if (name.startsWith('Condition:')) game.conditions.add(name.slice('Condition:'.length));
    }
    for (const name of game.multipliers) game.produced.add(name);
    for (const [name, locations] of shared.consumers) {
      game.consumers.set(name, [...locations, ...game.consumers.get(name) ?? []]);
    }
  }
  return { poe1: poe1Producers, poe2: poe2Producers, skillStageSuffixes, socketPrefixes };
}

let calcProducers: ReturnType<typeof discoverCalcProducers>;
beforeAll(() => { calcProducers = discoverCalcProducers(); });

it.each(['poe1', 'poe2'] as const)('provides an EvalContext stat for every static %s calculation tag', game => {
  const { consumers, stats } = calcProducers[game];
  const missing = [...consumers].filter(([stat]) => !stats.has(stat))
    .map(([stat, locations]) => stat + ' at ' + locations.join(', ')).sort();
  expect(missing).toEqual([]);
});

function* catalogMods(gem: GemDefinition): Generator<readonly [string, CompiledGemMod]> {
  for (const mod of gem.compiledMods ?? []) yield ['base', mod];
  for (const mod of gem.qualityCompiledMods ?? []) yield ['quality', mod];
  for (const [level, snapshot] of Object.entries(gem.levelScaling ?? {})) {
    for (const mod of snapshot.compiledMods ?? []) yield [`level ${level}`, mod];
  }
  for (const part of gem.parts ?? []) {
    for (const mod of part.compiledMods ?? []) yield [`part ${part.index}`, mod];
    for (const [level, snapshot] of Object.entries(part.levels ?? {})) {
      for (const mod of snapshot.compiledMods ?? []) yield [`part ${part.index} level ${level}`, mod];
    }
  }
}

function tagVariables(tag: ModTag): ReadonlyArray<string | undefined> {
  switch (tag.type) {
    case 'Condition': return [tag.var, ...tag.varList ?? []].flatMap(name => name.split('|'));
    case 'Multiplier': return [tag.var, tag.limitVar];
    case 'MultiplierThreshold': return [tag.var, ...tag.varList ?? [], tag.thresholdVar];
    case 'StatThreshold': return [tag.stat, ...tag.statList ?? [], tag.thresholdVar];
    case 'PerStat': return [tag.stat, ...tag.statList ?? [], tag.divVar, tag.limitVar];
    case 'PercentStat': return [tag.stat, ...tag.statList ?? [], tag.percentVar, tag.limitVar];
    default: return [];
  }
}

function taggedMod(tag: ModTag, value = 1): Mod {
  return { name: 'Damage', type: 'BASE', value, tags: [tag], source: 'Test', flags: 0, keywordFlags: 0 };
}

it('isolates domain writers while sharing common ones', () => {
  const { poe1, poe2 } = calcProducers;
  expect(poe2.conditions.has('DodgeRolledRecently')).toBe(true);
  expect(poe1.conditions.has('DodgeRolledRecently')).toBe(false);
  expect(poe1.multipliers.has('GoreblossomBloom')).toBe(true);
  expect(poe2.multipliers.has('GoreblossomBloom')).toBe(false);
  expect([poe1, poe2].every(scope => scope.conditions.has('UsingShield'))).toBe(true);
});

it('evaluates canonical threshold lists, dynamic bounds and actor scopes', () => {
  const ctx: ModEvalContext = {
    conditions: { EnemyIgnited: true },
    multipliers: { RequiredCharges: 3, FrenzyCharge: 20, RequiredDefence: 100 },
    stats: { Armour: 200 },
    actorStats: { parent: { PowerCharge: 1, FrenzyCharge: 1, Armour: 40, Evasion: 60 } },
    actorConditions: { parent: { EnemyChilled: true } },
  };
  const chargeLimit: ModTag = {
    type: 'MultiplierThreshold', varList: ['PowerCharge', 'FrenzyCharge', 'EnemyElementalAilmentCount'],
    thresholdVar: 'RequiredCharges', actor: 'parent',
  };
  expect(evaluateModTags(taggedMod(chargeLimit), ctx).active).toBe(true);
  expect(evaluateModTags(taggedMod({ ...chargeLimit, neg: true }), ctx).active).toBe(false);
  expect(evaluateModTags(taggedMod({ ...chargeLimit, actor: 'enemy' }), ctx).active).toBe(false);
  const defenceLimit: ModTag = {
    type: 'StatThreshold', statList: ['Armour', 'Evasion'], upper: true,
    thresholdVar: 'RequiredDefence', actor: 'parent',
  };
  expect(evaluateModTags(taggedMod(defenceLimit), ctx).active).toBe(true);
  expect(evaluateModTags(taggedMod({ ...defenceLimit, actor: undefined }), ctx).active).toBe(false);
});

it('keeps continuous PercentStat values and floors each consumed flask charge contribution', () => {
  const ctx: ModEvalContext = {
    conditions: {},
    multipliers: { ArcaneCloakConsumedMana: 0.64, KiloavaRecoverOnBlock: 5, ManaFlaskMaxChargesPercent: 35 },
    stats: { ManaUnreserved: 1234, Life: 2555, ManaFlask2MaxCharges: 71 },
  };
  const cloak: ModTag = { type: 'PercentStat', stat: 'ManaUnreserved', percentVar: 'ArcaneCloakConsumedMana', continuous: true };
  const kiloava: ModTag = { type: 'PercentStat', stat: 'Life', percentVar: 'KiloavaRecoverOnBlock', continuous: true };
  const flask: ModTag = { type: 'PercentStat', stat: 'ManaFlask2MaxCharges', percentVar: 'ManaFlaskMaxChargesPercent', floor: true };
  expect(applyModTagEval(10, evaluateModTags(taggedMod(cloak, 10), ctx))).toBeCloseTo(78.976, 10);
  expect(applyModTagEval(100, evaluateModTags(taggedMod(cloak, 100), ctx))).toBeCloseTo(789.76, 10);
  expect(applyModTagEval(1, evaluateModTags(taggedMod(kiloava), ctx))).toBe(127.75);
  expect(applyModTagEval(1, evaluateModTags(taggedMod(flask), ctx))).toBe(24);
});

// Only exact tag-type/name pairs are exempt. Imported ConfigOptions can feed the
// generic raw-input setters in calcSetup, but a broad string cannot prove a writer.
// Pin those inputs and missing upstream mechanics to the catalog that uses them.
const externalTags = {
  poe1: {
    version: '3_30',
    Condition: [
      // Upstream combat, enemy and skill configuration.
      'AnimatingLingeringBlades', 'BlockedRecently', 'BloodSacramentReservationEHP', 'ChangedStanceRecently',
      'ChannellingCyclone', 'CombatRushActive', 'ConsumedCorpseRecently', 'Disgorged', 'Effective',
      'EnemyBleeding', 'EnemyInFrostGlobe', 'EnemySapped', 'EnemyStunned', 'Maimed', 'MeatShieldEnemyNearYou',
      'MistyReflection', 'RavenousCorpseConsumed', 'WardBrokenPast2Seconds', 'alwaysFinalRepeat',
      ...['ChaosResistance', 'PhysAsFire', 'PhysAsLightning', 'RegenLife', 'RegenMana', 'SelfCurseEffect']
        .map(effect => 'DivineSentinel' + effect),
      ...['Cold', 'Fire', 'Lightning'].map(element => `WaveOfConviction${element}ExposureActive`),
      // Buff, debuff and conversion state without a dedicated runtime producer.
      'AffectedByVaalSmite', 'ExsanguinateDebuffIsFireDamage', 'InflictedAilmentRecently', 'PhantasmalMight',
      'ReapDebuffIsFireDamage', 'RejuvenationTotemManaRegen', 'enemyMalignantMadness',
    ],
    Multiplier: [
      // Item-granted skills and ancestor tattoo counters.
      'CinderflameStacks', 'CrabBarrier', 'LunarProtection', 'LunarResistance', 'NearbyBleedingEnemies',
      'RaisedSpider', 'SpectralWolfCount', 'SpiderWebApplyStack', 'SunscaldStack', 'WeepingBlackStacks',
      ...['Arohongui', 'Hinekora', 'Kitava', 'Ngamahu', 'Ramako', 'Rongokurai', 'Tasalio', 'Tawhoa',
        'Tukohama', 'Valako'].map(tribe => tribe + 'Tattoo'),
      // Configured counters and upstream-only skill limits and duration calculations.
      '100msFrostBombDuration', 'AdditionalMeleeRange', 'AllocatedKeystone', 'CorpseConsumedRecently',
      'CritRecently', 'IntensityLimit', 'MomentumStacksRemoved', 'NearbyEnemies', 'NearbyNonGolemMinion',
      'OtherworldlyPressure', 'OverloadedIntensity', 'PerforateSpikeOverlap', 'PlacedDuration',
      'RageSacrificed', 'RuptureStack', 'SteelWardCount', 'VoltaxicWaitingStages',
    ],
  },
  poe2: {
    version: '1_0',
    Condition: [
      // External combat history, target state and skill choices from ConfigOptions.
      'AilmentConsumed', 'Bleeding', 'BlockedRecently', 'Effective', 'EnemyBleeding', 'EnemyCrushed',
      'EnemyHigherLifePercent', 'EnemyIsolated', 'FrozenEnemyRecently', 'HitMeleeRecently', 'HitProjectileRecently',
      'KilledShockedLast3Seconds', 'UsedLifeFlaskInPast8Sec', 'UsedManaFlaskInPast8Sec', 'UsedTravelSkillRecently',
      ...['Cold', 'Fire', 'Lightning'].flatMap(element => ['EyeOfWinter' + element, 'WhirlwindBuff' + element]),
      // Projectile return and ancestral totem state still lack dedicated writers.
      'ReturningProjectile', 'StrategicEmbankments',
    ],
    Multiplier: [
      // Skill caps, item-granted locust stacks and configured elemental rotation.
      'DemonFlameMaximum', 'LocustStacks', 'StoicismCap',
      ...['Cold', 'Fire', 'Lightning'].map(element => `ElementalConflux${element}Effect`),
    ],
  },
};

it.each(['poe1', 'poe2'] as const)('provides canonical tags and variable producers for the hydrated %s gem catalog', game => {
  const previous = getGemsForGame(game);
  const path = new URL(`../../../apps/web/public/data/${game}-gems.json`, import.meta.url);
  const payload: CompactGemsPayload = JSON.parse(readFileSync(path, 'utf8'));
  try {
    registerGemsData(game, payload);
    const produced = new Set(calcProducers[game].produced);
    const conditions = new Set(calcProducers[game].conditions);
    const multipliers = new Set(calcProducers[game].multipliers);
    for (const prefix of calcProducers.socketPrefixes) {
      for (const slot of getRuleset(game).equipmentSlots) multipliers.add(prefix + slot);
    }
    const mods = getGemsForGame(game).flatMap(gem => {
      const compactName = gem.name.en.replace(/\s+/g, '');
      const compiled = Array.from(catalogMods(gem));
      const stageCap = `Multiplier:${compactName}MaxStages`.toLowerCase();
      if (compiled.some(([, mod]) => mod.type === 'BASE' && mod.name.toLowerCase() === stageCap)) {
        for (const suffix of calcProducers.skillStageSuffixes.ordinary) multipliers.add(compactName + suffix);
        for (const suffix of calcProducers.skillStageSuffixes.lowercaseOf) multipliers.add(compactName.replace(/Of/g, 'of') + suffix);
      }
      return compiled.map(([location, mod]) => ({ location: `${gem.id} ${location} ${mod.name}`, mod }));
    });
    expect(mods.length).toBeGreaterThan(0);
    for (const { mod } of mods) {
      if (mod.type === 'FLAG' && mod.name.startsWith('Condition:')) conditions.add(mod.name.slice('Condition:'.length));
      if (typeof mod.value !== 'number') continue;
      if (mod.name.startsWith('Multiplier:')) multipliers.add(mod.name.slice('Multiplier:'.length));
      else produced.add(mod.name);
    }
    for (const name of multipliers) produced.add(name);
    const legacy = new Set<string>();
    const unsupported = new Set<string>();
    const missing = new Map<string, string>();
    const manifest = JSON.parse(readFileSync(new URL('manifest.json', path), 'utf8'));
    const external = externalTags[game];
    expect(external.version).toBe(manifest.games[game].latestTreeVersion);
    const allowed = new Set([
      ...external.Condition.map(name => 'Condition:' + name),
      ...external.Multiplier.map(name => 'Multiplier:' + name),
    ]);
    const checked = new Set<string>();
    for (const { location, mod } of mods) {
      for (const tag of mod.tags ?? []) {
        checked.add(tag.type);
        if (!SUPPORTED_MOD_TAG_TYPES.has(tag.type)) unsupported.add(`${location}: ${tag.type}`);
        if (tag.type === 'Condition') {
          for (const variable of [tag.var, ...tag.varList ?? []]) {
            if (/^(?:(?:MultiplierThreshold|StatThreshold|PercentStat|SkillName|SkillId):|DistanceRamp)/.test(variable)) {
              legacy.add(`${location}: ${variable}`);
            }
          }
        }
        for (const name of tagVariables(tag)) {
          const writers = tag.type === 'Condition' ? conditions :
            tag.type === 'Multiplier' && name === tag.var ? multipliers : produced;
          if (name !== undefined && !writers.has(name)) {
            const key = `${tag.type}:${name}`;
            if (!missing.has(key)) missing.set(key, location);
          }
        }
      }
    }
    expect(checked).toContain('Multiplier');
    expect(checked).toContain('Condition');
    expect([...legacy].sort(), 'legacy condition encodings').toEqual([]);
    expect([...unsupported].sort(), 'unsupported tag types').toEqual([]);
    expect([...allowed].filter(key => !missing.has(key)), 'stale external tag exceptions').toEqual([]);
    const orphans = [...missing].filter(([key]) => !allowed.has(key)).sort();
    expect(orphans.map(([name, location]) => `${name} at ${location}`), 'tag variables without a producer').toEqual([]);
  } finally {
    setRegisteredGems(game, previous);
  }
});

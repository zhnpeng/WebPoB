import { readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const parser = resolve(root, 'packages/calc/src/modParser.ts');
const entries = new Set(['parseModLine', 'parseModLines', 'parseModLineWithProvenance']);
const options: ts.CompilerOptions = {
  types: [], target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noUncheckedIndexedAccess: true,
  jsx: ts.JsxEmit.ReactJSX, baseUrl: root, paths: { '@webpob/*': ['packages/*/src/index.ts'] },
};

function makeProgram(files: string[], examples = new Map<string, string>()) {
  const host = ts.createCompilerHost(options, true);
  const read = host.readFile;
  host.readFile = path => examples.get(path) ?? read(path);
  return ts.createProgram([...files, ...examples.keys()], options, host);
}

function validateSignatures(file: ts.SourceFile) {
  const found = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === 'ALL_PARSER_RULES') throw Error('Mixed game rules');
    if (ts.isInterfaceDeclaration(node) && node.name.text === 'ParseModOptions') {
      const game = node.members.find(member => member.name?.getText() === 'game');
      if (game && ts.isPropertySignature(game) && !game.questionToken && game.type?.getText() === 'GameId') {
        found.add('game');
      }
    }
    if (ts.isFunctionDeclaration(node) && node.name && entries.has(node.name.text) ||
        ts.isFunctionTypeNode(node) && ts.isPropertySignature(node.parent) &&
        ts.isInterfaceDeclaration(node.parent.parent) && node.parent.parent.name.text === 'ParserRule') {
      const opts = node.parameters[2];
      expect(opts?.type?.getText()).toBe('ParseModOptions');
      expect(opts?.questionToken ?? opts?.initializer).toBeUndefined();
      found.add(ts.isFunctionDeclaration(node) ? node.name!.text : 'build');
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  expect(found).toEqual(new Set([...entries, 'game', 'build']));
}

// These existing negative controls deliberately call the other game. Keep the
// exact calls pinned so new production or test calls cannot inherit an exemption.
const crossGameControls = new Set<string>([
  "packages/calc/src/poe1/poe1Round3CraftCalc.test.ts parseModLineWithProvenance(line, 'Item', { game: 'poe2' })",
  "packages/calc/src/poe1/poe1Round3CraftCalc.test.ts parseModLineWithProvenance('Permanently Intimidate Enemies on Block', 'Item', { game: 'poe2', })",
  "packages/calc/src/poe1/poe1Round3CraftCalc.test.ts parseModLineWithProvenance('Gain Arcane Surge on Hit with Spells', 'Item', { game: 'poe2', })",
  "packages/calc/src/poe1/poe1WilmaBurningAndTotemMechanics.test.ts parseModLines(['20% increased Attack and Cast Speed'], 'Synthetic', { game: 'poe2' })",
  "packages/calc/src/poe1/poe1WilmaBurningAndTotemMechanics.test.ts parseModLines(['23% increased Burning Damage'], 'Synthetic', { game: 'poe2' })",
  "packages/calc/src/poe2/poe2BoostedEmpowered.test.ts parseModLine('Exerted Attacks have 25% increased Area of Effect', 'Synthetic', { game: 'poe1' })",
  "packages/calc/src/poe2/poe2FullyBrokenArmour.test.ts parseModLine(line!, 'Synthetic', { game: 'poe1' })",
  "packages/calc/src/poe2/poe2GuardParryAndSoulCore.test.ts parseModLines([line], 'Stone Charm', { game: 'poe1' })",
  "packages/calc/src/poe2/poe2Patch101Mechanics.test.ts parseModLines(['Hulking Form', 'all_damage_can_shock', 'all_damage_can_chill'], 'Test', { game: 'poe1' })",
  "packages/calc/src/poe2/poe2R2ModParserFixes.test.ts parseModLines(node.st ?? [], 'PoE 1 baseline', { game: 'poe1' })",
  "packages/calc/src/poe2/poe2R2ModParserFixes.test.ts parseModLine(line, 'PoE 1 baseline', { game: 'poe1' })",
  "packages/calc/src/poe2/poe2R2ModParserFixes.test.ts parseModLine(line, 'Legacy', { game: 'poe1' })",
  "packages/calc/src/poe2/poe2ShieldsAndTraps.test.ts parseModLine('Cannot use Shield Skills', 'item', { game: 'poe1' })",
  "packages/calc/src/poe2/poe2Sync2854And2873.test.ts parseModLine('Critical Strikes have Culling Strike', 'Item', { game: 'poe1' })",
  "packages/calc/src/poe2/poe2Sync2876UniquesAndStun.test.ts parseModLine('Chaos Incarnate', 'Test', { game: 'poe1' })",
  "packages/calc/src/poe2/poe2UpstreamSync1c42e59.test.ts parseModLine('Iron Will', 'test', { game: 'poe1' })",
  "packages/calc/src/poe2/poe2UpstreamSync1c42e59.test.ts parseModLine('Iron Grip', 'test', { game: 'poe1' })",
  "packages/calc/src/poe2/poe2V026AccuracyRegression.test.ts parseModLine(line, 'Temporalis', { game: 'poe1' })",
  "packages/calc/src/poe2/poe2V1Batch3ModParser.test.ts parseModLineWithProvenance(line, source, { game: 'poe1' })",
  "packages/calc/src/poe2/poe2WeaponSet3.test.ts parseModLine(line, 'Synthetic', { game: 'poe1' })",
]);

function inspect(program: ts.Program, files: readonly string[]) {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(parser)!;
  const declarations = source.statements.filter(ts.isFunctionDeclaration)
    .filter(fn => fn.name && entries.has(fn.name.text));
  const targets = new Set(declarations.map(fn => checker.getSymbolAtLocation(fn.name!)!));
  const gameType = checker.getTypeOfSymbolAtLocation(
    checker.getTypeAtLocation(declarations[0]!.parameters[2]!).getProperty('game')!, source);
  const errors: string[] = [];
  const controls = new Set(crossGameControls);
  const isTarget = (symbol?: ts.Symbol) => !!symbol &&
    targets.has(symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);
  const isParser = (node: ts.Expression) => {
    if (isTarget(checker.getSymbolAtLocation(node))) return true;
    // A destructured binding has its own symbol but retains the original call signature.
    return checker.getTypeAtLocation(node).getCallSignatures().some(signature =>
      declarations.some(fn => fn === signature.declaration));
  };
  const unsafe = (type: ts.Type) => Boolean(type.flags &
    (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never | ts.TypeFlags.Undefined | ts.TypeFlags.Null));
  function invalidInput(node: ts.Expression, seen = new Set<ts.Expression>()): boolean {
    if (seen.has(node)) return false;
    seen.add(node);
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
      return node.type.getText() !== 'const' || invalidInput(node.expression, seen);
    }
    if (ts.isNonNullExpression(node)) return true;
    if (ts.isParenthesizedExpression(node) || ts.isSatisfiesExpression(node)) return invalidInput(node.expression, seen);
    if (ts.isConditionalExpression(node)) return invalidInput(node.whenTrue, seen) || invalidInput(node.whenFalse, seen);
    if (ts.isIdentifier(node)) {
      const decl = checker.getSymbolAtLocation(node)?.valueDeclaration;
      if (decl && ts.isVariableDeclaration(decl) && decl.initializer) {
        return invalidInput(decl.initializer, seen);
      }
    }
    if (ts.isObjectLiteralExpression(node)) {
      let explicit = false;
      for (const member of node.properties) {
        if (ts.isSpreadAssignment(member)) {
          const type = checker.getTypeAtLocation(member.expression);
          if (explicit && (unsafe(type) || type.getProperty('game') || type.getStringIndexType())) return true;
          if (invalidInput(member.expression, seen)) return true;
        } else if (member.name && member.name.getText().replace(/['"]/g, '') === 'game') {
          explicit = true;
          if (ts.isPropertyAssignment(member) && invalidInput(member.initializer, seen)) return true;
          if (ts.isShorthandPropertyAssignment(member)) {
            const decl = checker.getShorthandAssignmentValueSymbol(member)?.valueDeclaration;
            if (decl && ts.isVariableDeclaration(decl) && decl.initializer && invalidInput(decl.initializer, seen)) return true;
          }
        }
      }
    }
    return false;
  }
  for (const path of files) {
    const file = program.getSourceFile(path)!;
    const name = relative(root, path);
    const domain = name.match(/\/(poe[12])\//)?.[1];
    const report = (node: ts.Node, reason: string) => {
      const line = file.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      errors.push(name + ':' + line + ' ' + reason + ' ' + node.getText().replace(/\s+/g, ' '));
    };
    function checkCall(call: ts.CallExpression) {
      const arg = call.arguments[2];
      if (!arg) return report(call, 'missing options');
      const type = checker.getTypeAtLocation(arg);
      const prop = type.getProperty('game');
      if (unsafe(type) || !prop || prop.flags & ts.SymbolFlags.Optional || invalidInput(arg)) {
        return report(call, 'unsafe options');
      }
      const game = checker.getTypeOfSymbolAtLocation(prop, arg);
      if (unsafe(game) || !checker.isTypeAssignableTo(game, gameType)) return report(call, 'invalid game');
      if (domain && game.isStringLiteral() && game.value !== domain &&
          !controls.delete(name + ' ' + call.getText().replace(/\s+/g, ' '))) report(call, 'opposite game');
    }
    // Avoid forcing type inference for every identifier in a complete workspace.
    const candidates = new Set(entries);
    const namespaces = new Set<string>();
    function collect(node: ts.Node) {
      if (ts.isImportSpecifier(node) && isTarget(checker.getSymbolAtLocation(node.name))) {
        candidates.add(node.name.text);
      } else if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) {
        const key = node.propertyName ?? node.name;
        if (entries.has(key.getText().replace(/['"]/g, ''))) candidates.add(node.name.text);
      }
      if (ts.isNamespaceImport(node)) namespaces.add(node.name.text);
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer &&
          (ts.isAwaitExpression(node.initializer) || ts.isIdentifier(node.initializer) && namespaces.has(node.initializer.text))) {
        namespaces.add(node.name.text);
      }
      ts.forEachChild(node, collect);
    }
    collect(file);
    function isReference(node: ts.Node): node is ts.Expression {
      if (ts.isPropertyAccessExpression(node)) return entries.has(node.name.text);
      if (ts.isElementAccessExpression(node)) {
        return ts.isStringLiteralLike(node.argumentExpression) && entries.has(node.argumentExpression.text);
      }
      if (!ts.isIdentifier(node) || !candidates.has(node.text)) return false;
      const parent = node.parent;
      if (ts.isBindingElement(parent)) return false;
      return !((ts.isFunctionDeclaration(parent) || ts.isVariableDeclaration(parent) ||
        ts.isParameter(parent) || ts.isPropertyAccessExpression(parent)) && parent.name === node);
    }
    function visit(node: ts.Node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) return;
      if (ts.isElementAccessExpression(node) && !ts.isStringLiteralLike(node.argumentExpression) &&
          (!ts.isIdentifier(node.expression) || namespaces.has(node.expression.text)) &&
          [...entries].some(key => isTarget(checker.getTypeAtLocation(node.expression).getProperty(key)))) {
        report(node, 'dynamic parser access');
      } else if (isReference(node) && isParser(node)) {
        let ref: ts.Node = node;
        while (ts.isParenthesizedExpression(ref.parent)) ref = ref.parent;
        const parent = ref.parent;
        if (ts.isCallExpression(parent) && parent.expression === ref) checkCall(parent);
        else report(node, 'parser escaped');
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  return errors;
}

describe('game-scoped modifier parser', () => {
  it('requires explicit game selection in every production and test call', () => {
    const files = ['packages', 'apps'].flatMap(group =>
      readdirSync(resolve(root, group), { withFileTypes: true }).flatMap(pkg => {
        if (!pkg.isDirectory()) return [];
        const dir = resolve(root, group, pkg.name, 'src');
        return ts.sys.readDirectory(dir, ['.ts', '.tsx']).filter(path => !path.endsWith('.d.ts'));
      }));
    const program = makeProgram(files);
    validateSignatures(program.getSourceFile(parser)!);
    expect(inspect(program, files)).toEqual([]);
  }, 90_000);

  it('follows aliases, barrel exports, dynamic imports and destructuring without matching local names', () => {
    const setup = `
      import { parseModLine as parse } from '../modParser.js';
      import * as calc from '@webpob/calc';
      const { parseModLines: many } = calc;
      const dynamic = await import('@webpob/calc');
      declare const test: boolean, key: string;
      declare const optional: { game?: 'poe1' };
      declare const maybe: { game: 'poe1' | undefined };
      declare const opaque: unknown, untyped: any;
    `;
    const examples = new Map<string, string>();
    const snippet = (code: string) => {
      const file = resolve(root, 'packages/calc/src/poe1/probe' + examples.size + '.ts');
      examples.set(file, setup + code);
      return file;
    };
    const good = snippet(`
      function parseModLine(a: string) { return a; }
      parseModLine('local');
      parse('', '', { game: 'poe1' });
      many([], '', { ...optional, game: 'poe1' });
      dynamic.parseModLineWithProvenance('', '', { game: 'poe1' });
    `);
    const bad = [
      "parse('', '')", "many([], '', optional)", "parse('', '', maybe)",
      "calc.parseModLine('', '', untyped)", "parse('', '', { game: untyped })",
      "parse('', '', { game: opaque })", "parse('', '', { game: 'poe2' })",
      "parse('', '', { game: 'poe1', ...optional })", "parse('', '', {} as { game: 'poe1' })",
      "parse('', '', test ? { game: 'poe1' } : undefined)",
      "dynamic.parseModLineWithProvenance('', '', {})", "calc['parseModLines']([], '')",
      "many.apply(null, [])", "parse.call(null, '', '')", "const escaped = parse",
      "const game = untyped as 'poe1'; parse('', '', { game })",
      "const cfg = {} as { game: 'poe1' }; const opts = cfg; parse('', '', opts)",
      "parse('', '', { game: maybe.game! })",
      "const f = calc.parseModLine", "const escaped = many", "calc[key]('', '')",
    ].map(snippet);
    // Keep synthetic checking independent of the real workspace and its other dependencies.
    examples.set(parser, `
      type GameId = 'poe1' | 'poe2';
      interface ParseModOptions { game: GameId }
      export function parseModLine(a: string, b: string, opts: ParseModOptions) {}
      export function parseModLines(a: string[], b: string, opts: ParseModOptions) {}
      export function parseModLineWithProvenance(a: string, b: string, opts: ParseModOptions) {}
    `);
    examples.set(resolve(root, 'packages/calc/src/index.ts'), "export * from './modParser.js'");
    const program = makeProgram([], examples);
    expect(inspect(program, [good])).toEqual([]);
    for (const file of bad) expect(inspect(program, [file]), examples.get(file)).not.toEqual([]);
  }, 60_000);
});

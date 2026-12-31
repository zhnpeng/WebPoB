import { readdirSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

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
  if (!ts.isForOfStatement(loop) || !ts.isIdentifier(loop.expression)) return [];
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

it('provides an EvalContext stat for every static calculation tag', () => {
  const sources = readdirSync(sourceRoot, { recursive: true, encoding: 'utf8' })
    .filter(name => name.endsWith('.ts') && !/\.(?:test|spec)\.ts$/.test(name))
    .map(name => sourceRoot + name);
  const options: ts.CompilerOptions = { noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.ESNext };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = file =>
    ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ESNext, true);
  const program = ts.createProgram(sources, options, host);
  const checker = program.getTypeChecker();
  const produced = new Set<string>();
  const consumers = new Map<string, string[]>();
  const collectNames = (expression: ts.Expression) => {
    for (const name of producerNames(expression, checker)) produced.add(name);
  };
  const collectStatsRecord = (expression: ts.Expression) => {
    const value = unwrap(expression);
    if (!ts.isObjectLiteralExpression(value)) return;
    for (const member of value.properties) {
      if (ts.isPropertyAssignment(member) || ts.isShorthandPropertyAssignment(member)) {
        const name = propertyName(member.name);
        if (name !== undefined) produced.add(name);
        else if (ts.isComputedPropertyName(member.name)) collectNames(member.name.expression);
      }
    }
  };

  for (const source of program.getSourceFiles()) {
    const visit = (node: ts.Node) => {
      if (ts.isObjectLiteralExpression(node)) {
        const type = property(node, 'type');
        const stat = property(node, 'stat');
        if (type && stat && ts.isStringLiteralLike(type) && statTags.has(type.text) && ts.isStringLiteralLike(stat)) {
          const line = source.getLineAndCharacterOfPosition(stat.getStart(source)).line + 1;
          const location = relative(sourceRoot, source.fileName) + ':' + line;
          consumers.set(stat.text, [...(consumers.get(stat.text) ?? []), location]);
        }
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.arguments[0]) {
        const argument = unwrap(node.arguments[0]);
        if (node.expression.name.text === 'setStat') collectNames(argument);
        if (node.expression.name.text === 'setEvalContext' && ts.isObjectLiteralExpression(argument)) {
          const stats = property(argument, 'stats');
          if (stats) collectStatsRecord(stats);
        }
      }
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const target = node.left;
        if (ts.isPropertyAccessExpression(target) && target.name.text === 'stats') collectStatsRecord(node.right);
        if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
          const record = target.expression;
          if (ts.isPropertyAccessExpression(record) && record.name.text === 'stats') {
            if (ts.isPropertyAccessExpression(target)) produced.add(target.name.text);
            else collectNames(target.argumentExpression);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  const missing = [...consumers].filter(([stat]) => !produced.has(stat))
    .map(([stat, locations]) => stat + ' at ' + locations.join(', ')).sort();
  expect(missing).toEqual([]);
});

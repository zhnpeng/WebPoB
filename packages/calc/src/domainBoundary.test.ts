import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');

type Domain = 'poe1' | 'poe2';

const SOURCE_FILE_RE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

function discoverDomainRoots(): Record<Domain, string[]> {
  const roots: Record<Domain, string[]> = { poe1: [], poe2: [] };
  for (const group of ['packages', 'apps']) {
    const groupDir = path.join(REPO_ROOT, group);
    if (!fs.existsSync(groupDir)) continue;
    for (const pkg of fs.readdirSync(groupDir, { withFileTypes: true })) {
      if (!pkg.isDirectory()) continue;
      const srcDir = path.join(groupDir, pkg.name, 'src');
      if (!fs.existsSync(srcDir)) continue;
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const abs = path.join(dir, entry.name);
          if (entry.name === 'poe1' || entry.name === 'poe2') {
            roots[entry.name].push(path.relative(REPO_ROOT, abs).split(path.sep).join('/'));
          } else {
            walk(abs);
          }
        }
      };
      walk(srcDir);
    }
  }
  roots.poe1.sort();
  roots.poe2.sort();
  return roots;
}

function collectSourceFiles(relDir: string): string[] {
  const absDir = path.join(REPO_ROOT, relDir);
  if (!fs.existsSync(absDir)) return [];
  const results: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else if (SOURCE_FILE_RE.test(entry.name)) {
        results.push(path.relative(REPO_ROOT, abs).split(path.sep).join('/'));
      }
    }
  };
  walk(absDir);
  return results.sort();
}

const VI_MOCK_METHODS = new Set(['mock', 'doMock', 'importActual']);

function extractStaticString(expr: ts.Expression | undefined): string | null {
  if (!expr) return null;
  if (ts.isParenthesizedExpression(expr)) {
    return extractStaticString(expr.expression);
  }
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return expr.text;
  }
  return null;
}

function scriptKindFor(fileName: string): ts.ScriptKind {
  if (fileName.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (fileName.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (fileName.endsWith('.js') || fileName.endsWith('.mjs') || fileName.endsWith('.cjs')) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

/**
 * Extracts all static module specifiers using the TypeScript Compiler API AST:
 * - `import ... from '...'` and side-effect `import '...'`
 * - `export ... from '...'`
 * - `import x = require('...')`
 * - dynamic `import('...')` / ``import(`...`)``
 * - `require('...')`
 * - `vi.mock('...')` / `vi.doMock('...')` / `vi.importActual('...')`
 */
export function extractModuleSpecifiersAst(sourceText: string, fileName = 'virtual.ts'): string[] {
  const sf = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, scriptKindFor(fileName));
  const specifiers: string[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const spec = extractStaticString(node.moduleSpecifier);
      if (spec) specifiers.push(spec);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const spec = extractStaticString(node.moduleSpecifier);
      if (spec) specifiers.push(spec);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const spec = extractStaticString(node.moduleReference.expression);
      if (spec) specifiers.push(spec);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      const spec = extractStaticString(node.argument.literal as ts.Expression);
      if (spec) specifiers.push(spec);
    } else if (ts.isCallExpression(node)) {
      const arg0 = node.arguments[0];
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const spec = extractStaticString(arg0);
        if (spec) specifiers.push(spec);
      } else if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
        const spec = extractStaticString(arg0);
        if (spec) specifiers.push(spec);
      } else if (
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'vi' &&
        VI_MOCK_METHODS.has(node.expression.name.text)
      ) {
        const spec = extractStaticString(arg0);
        if (spec) specifiers.push(spec);
      } else if (
        ts.isElementAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'vi'
      ) {
        const method = extractStaticString(node.expression.argumentExpression);
        if (method && VI_MOCK_METHODS.has(method)) {
          const spec = extractStaticString(arg0);
          if (spec) specifiers.push(spec);
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return specifiers;
}

export function resolvesIntoDomain(fromRepoRelFile: string, specifier: string, forbidden: Domain): boolean {
  const segmentRe = new RegExp(`(^|/)${forbidden}(/|$)`);
  if (specifier.startsWith('.')) {
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(fromRepoRelFile), specifier));
    return segmentRe.test(resolved);
  }
  return segmentRe.test(specifier);
}

function findCrossDomainViolations(
  domainRoots: Record<Domain, string[]>,
  sourceDomain: Domain,
  forbiddenDomain: Domain,
): { scannedDirs: string[]; scannedFiles: number; violations: string[] } {
  const scannedDirs = domainRoots[sourceDomain];
  const files = scannedDirs.flatMap(collectSourceFiles);
  const violations: string[] = [];
  for (const relFile of files) {
    const src = fs.readFileSync(path.join(REPO_ROOT, relFile), 'utf8');
    for (const spec of extractModuleSpecifiersAst(src, relFile)) {
      if (resolvesIntoDomain(relFile, spec, forbiddenDomain)) {
        violations.push(`${relFile} -> "${spec}"`);
      }
    }
  }
  return { scannedDirs, scannedFiles: files.length, violations };
}

describe('Single-Repo Domain Boundary Guard (AST)', () => {
  const domainRoots = discoverDomainRoots();

  it('auto-discovers poe1/ and poe2/ domain directories across packages/ and apps/', () => {
    expect(domainRoots.poe1).toContain('packages/calc/src/poe1');
    expect(domainRoots.poe1).toContain('apps/web/src/components/poe1');
    expect(domainRoots.poe1).toContain('apps/web/src/utils/poe1');
    expect(domainRoots.poe2).toContain('packages/calc/src/poe2');
    expect(domainRoots.poe2).toContain('packages/codec/src/poe2');
    expect(domainRoots.poe2).toContain('apps/web/src/components/poe2');
    expect(domainRoots.poe2).toContain('apps/web/src/utils/poe2');
  });

  it('forbids any poe1/ module or test from importing poe2/ modules', () => {
    const { scannedFiles, violations } = findCrossDomainViolations(domainRoots, 'poe1', 'poe2');
    expect(scannedFiles).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });

  it('forbids any poe2/ module or test from importing poe1/ modules', () => {
    const { scannedFiles, violations } = findCrossDomainViolations(domainRoots, 'poe2', 'poe1');
    expect(scannedFiles).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });

  describe('AST specifier extractor self-tests (anti-bypass & zero false positives)', () => {
    const cases: Array<{ name: string; code: string; expectedForbidden: boolean }> = [
      {
        name: 'catches side-effect import sandwiched between other imports',
        code: `import './setup.js';\nimport '../poe2/x.js';\nimport { a } from './a.js';`,
        expectedForbidden: true,
      },
      {
        name: 'catches side-effect import immediately after export const',
        code: `export const x = 1;\nimport '../poe2/x.js';`,
        expectedForbidden: true,
      },
      {
        name: 'catches re-export from forbidden domain',
        code: `export { foo } from '../poe2/foo.js';`,
        expectedForbidden: true,
      },
      {
        name: 'catches CommonJS require()',
        code: `const m = require('../poe2/x');`,
        expectedForbidden: true,
      },
      {
        name: 'catches TypeScript import = require()',
        code: `import m = require('../poe2/x');`,
        expectedForbidden: true,
      },
      {
        name: 'catches dynamic import() with single quotes',
        code: `const m = await import('../poe2/x');`,
        expectedForbidden: true,
      },
      {
        name: 'catches dynamic import() with no-substitution template literal',
        code: 'const m = await import(`../poe2/x`);',
        expectedForbidden: true,
      },
      {
        name: 'catches vi.mock() targeting forbidden domain',
        code: `vi.mock('../poe2/x', () => ({}));`,
        expectedForbidden: true,
      },
      {
        name: 'catches parenthesized dynamic import()',
        code: `const m = await import(('../poe2/x'));`,
        expectedForbidden: true,
      },
      {
        name: 'catches TypeScript import() type query (ImportTypeNode)',
        code: `type X = import('../poe2/x').X;`,
        expectedForbidden: true,
      },
      {
        name: "catches bracket-notation vi['mock']() / vi['doMock']() / vi['importActual']()",
        code: `vi['mock']('../poe2/x', () => ({}));\nvi['doMock']('../poe2/y', () => ({}));\nawait vi['importActual']('../poe2/z');`,
        expectedForbidden: true,
      },
      {
        name: 'ignores import-like text inside comments and string literals',
        code: [
          `// import '../poe2/x.js';`,
          `/* export * from '../poe2/y.js'; require('../poe2/z'); */`,
          `const doc = "import '../poe2/x.js'; import('../poe2/y.js');";`,
          'const tpl = `require("../poe2/z")`;',
          `import { ok } from '../modDb.js';`,
        ].join('\n'),
        expectedForbidden: false,
      },
    ];

    it.each(cases)('$name', ({ code, expectedForbidden }) => {
      const specs = extractModuleSpecifiersAst(code, 'packages/calc/src/poe1/virtual.ts');
      const hasForbidden = specs.some((spec) =>
        resolvesIntoDomain('packages/calc/src/poe1/virtual.ts', spec, 'poe2'),
      );
      expect(hasForbidden).toBe(expectedForbidden);
    });
  });
});

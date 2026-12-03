import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');

type Domain = 'poe1' | 'poe2';

const DOMAIN_ROOTS: Record<Domain, string[]> = {
  poe1: [
    'packages/calc/src/poe1',
    'packages/codec/src/poe1',
    'apps/web/src/components/poe1',
    'apps/web/src/utils/poe1',
  ],
  poe2: [
    'packages/calc/src/poe2',
    'packages/codec/src/poe2',
    'apps/web/src/components/poe2',
    'apps/web/src/utils/poe2',
  ],
};

function collectSourceFiles(relDir: string): string[] {
  const absDir = path.join(REPO_ROOT, relDir);
  if (!fs.existsSync(absDir)) return [];
  const results: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else if (/\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/.test(entry.name)) {
        results.push(path.relative(REPO_ROOT, abs).split(path.sep).join('/'));
      }
    }
  };
  walk(absDir);
  return results.sort();
}

/**
 * Strips single-line and block comments while keeping string literals intact
 * so commented examples never produce false positives.
 */
function stripComments(source: string): string {
  return source.replace(
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match, literal) => (literal ? match : ''),
  );
}

function extractModuleSpecifiers(source: string): string[] {
  const clean = stripComments(source);
  const specifiers: string[] = [];
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?(['"])([^'"]+)\1/g,
    /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
    /\bvi\.mock\s*\(\s*(['"])([^'"]+)\1/g,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(clean)) !== null) {
      if (m[2]) specifiers.push(m[2]);
    }
  }
  return specifiers;
}

function resolvesIntoDomain(fromRepoRelFile: string, specifier: string, forbidden: Domain): boolean {
  const segmentRe = new RegExp(`(^|/)${forbidden}(/|$)`);
  if (specifier.startsWith('.')) {
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(fromRepoRelFile), specifier));
    return segmentRe.test(resolved);
  }
  return segmentRe.test(specifier);
}

function findCrossDomainViolations(sourceDomain: Domain, forbiddenDomain: Domain): {
  scannedFiles: number;
  violations: string[];
} {
  const files = DOMAIN_ROOTS[sourceDomain].flatMap(collectSourceFiles);
  const violations: string[] = [];
  for (const relFile of files) {
    const src = fs.readFileSync(path.join(REPO_ROOT, relFile), 'utf8');
    for (const spec of extractModuleSpecifiers(src)) {
      if (resolvesIntoDomain(relFile, spec, forbiddenDomain)) {
        violations.push(`${relFile} -> "${spec}"`);
      }
    }
  }
  return { scannedFiles: files.length, violations };
}

describe('Single-Repo Domain Boundary Guard (poe1/ vs poe2/)', () => {
  it('forbids any poe1/ module or test from importing poe2/ modules', () => {
    const { scannedFiles, violations } = findCrossDomainViolations('poe1', 'poe2');
    expect(scannedFiles).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });

  it('forbids any poe2/ module or test from importing poe1/ modules', () => {
    const { scannedFiles, violations } = findCrossDomainViolations('poe2', 'poe1');
    expect(scannedFiles).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });
});

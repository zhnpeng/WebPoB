import { defineConfig, type Plugin } from 'vitest/config';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const BYTES_PER_FORK_BUDGET = 5 * 1024 ** 3;

function buildLucideIconMap(): Map<string, string> {
  const map = new Map<string, string>();
  const esmDir = path.resolve(__dirname, 'apps/web/node_modules/lucide-react/dist/esm');
  const iconsDir = path.join(esmDir, 'icons');
  const barrel = path.join(esmDir, 'lucide-react.js');
  const iconsIndex = path.join(iconsDir, 'index.js');
  const parseExports = (file: string, baseDir: string) => {
    if (!fs.existsSync(file)) return;
    const text = fs.readFileSync(file, 'utf8');
    const re = /^export\s*\{([^}]+)\}\s*from\s*'([^']+)'/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const target = path.resolve(baseDir, m[2]!);
      for (const spec of m[1]!.split(',')) {
        const parts = spec.trim().match(/^default\s+as\s+(\w+)$/);
        if (parts) map.set(parts[1]!, target);
      }
    }
  };
  parseExports(iconsIndex, iconsDir);
  parseExports(barrel, esmDir);
  return map;
}

// Rewrite `import { X, Y as Z } from 'lucide-react'` in Vitest to direct per-icon ESM files
// so component tests do not load and transform all 1,700+ icon modules from the barrel.
function lucideDirectIconsPlugin(): Plugin {
  const iconMap = buildLucideIconMap();
  return {
    name: 'webpob-vitest-lucide-direct-icons',
    enforce: 'pre',
    transform(code, id) {
      if (
        iconMap.size === 0 ||
        id.includes('node_modules') ||
        id.endsWith('vitest.config.ts') ||
        !code.includes('lucide-react')
      ) {
        return null;
      }
      let changed = false;
      const rewritten = code.replace(
        /^import\s*\{([^}]*)\}\s*from\s*['"]lucide-react['"]\s*;?/gm,
        (full, specList: string) => {
          const direct: string[] = [];
          const fallback: string[] = [];
          for (const raw of specList.split(',')) {
            const spec = raw.trim();
            if (!spec) continue;
            if (/^type\s+/.test(spec)) {
              fallback.push(spec);
              continue;
            }
            const m = spec.match(/^(\w+)(?:\s+as\s+(\w+))?$/);
            const target = m ? iconMap.get(m[1]!) : undefined;
            if (m && target) {
              direct.push(`import ${m[2] ?? m[1]} from ${JSON.stringify(target)};`);
            } else {
              fallback.push(spec);
            }
          }
          if (direct.length === 0) return full;
          changed = true;
          if (fallback.length > 0) {
            direct.push(`import { ${fallback.join(', ')} } from 'lucide-react';`);
          }
          return direct.join('\n');
        },
      );
      return changed ? { code: rewritten, map: null } : null;
    },
  };
}

export function resolveVitestMaxForks(
  cpuCount = os.availableParallelism?.() ?? os.cpus().length,
  envValue = process.env.VITEST_MAX_FORKS,
  totalMemBytes = os.totalmem(),
): number {
  const override = Number(envValue);
  if (Number.isInteger(override) && override >= 1) {
    return override;
  }
  const cpuBudget = Math.min(6, Math.max(2, cpuCount - 2));
  const memBudget =
    Number.isFinite(totalMemBytes) && totalMemBytes > 0
      ? Math.max(2, Math.floor(totalMemBytes / BYTES_PER_FORK_BUDGET))
      : 6;
  return Math.min(cpuBudget, memBudget);
}

export default defineConfig({
  plugins: [lucideDirectIconsPlugin()],
  resolve: {
    alias: {
      '@webpob/core': path.resolve(__dirname, 'packages/core/src/index.ts'),
      '@webpob/i18n': path.resolve(__dirname, 'packages/i18n/src/index.ts'),
      '@webpob/data': path.resolve(__dirname, 'packages/data/src/index.ts'),
      '@webpob/codec': path.resolve(__dirname, 'packages/codec/src/index.ts'),
      '@webpob/craft': path.resolve(__dirname, 'packages/craft/src/index.ts'),
      '@webpob/calc/localItem': path.resolve(__dirname, 'packages/calc/src/localItem.ts'),
      '@webpob/calc': path.resolve(__dirname, 'packages/calc/src/index.ts'),
    },
  },
  test: {
    include: ['packages/**/src/**/*.test.ts', 'apps/**/src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    setupFiles: [path.resolve(__dirname, 'scripts/vitest-ipc-yield.setup.ts')],
    environment: 'node',
    testTimeout: 15000,
    pool: 'forks',
    poolOptions: {
      forks: {
        maxForks: resolveVitestMaxForks(),
      },
    },
  },
});

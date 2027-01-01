import { defineConfig } from 'vitest/config';
import path from 'node:path';
import os from 'node:os';

const BYTES_PER_FORK_BUDGET = 5 * 1024 ** 3;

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

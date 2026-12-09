import { defineConfig } from 'vitest/config';
import path from 'node:path';
import os from 'node:os';

export function resolveVitestMaxForks(
  cpuCount = os.availableParallelism?.() ?? os.cpus().length,
  envValue = process.env.VITEST_MAX_FORKS,
): number {
  const override = Number(envValue);
  return Number.isInteger(override) && override >= 1
    ? override
    : Math.min(6, Math.max(2, cpuCount - 2));
}

export default defineConfig({
  resolve: {
    alias: {
      '@webpob/core': path.resolve(__dirname, 'packages/core/src/index.ts'),
      '@webpob/i18n': path.resolve(__dirname, 'packages/i18n/src/index.ts'),
      '@webpob/data': path.resolve(__dirname, 'packages/data/src/index.ts'),
      '@webpob/codec': path.resolve(__dirname, 'packages/codec/src/index.ts'),
      '@webpob/calc/localItem': path.resolve(__dirname, 'packages/calc/src/localItem.ts'),
      '@webpob/calc': path.resolve(__dirname, 'packages/calc/src/index.ts'),
    },
  },
  test: {
    include: ['packages/**/src/**/*.test.ts', 'apps/**/src/**/*.test.ts', 'scripts/**/*.test.ts'],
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

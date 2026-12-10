import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveVitestMaxForks } from '../vitest.config';
import { resolveExperienceConcurrency } from './verify-build-experience.mjs';

afterEach(() => vi.unstubAllEnvs());

const AMPLE_MEM = 32 * 1024 ** 3;

describe('adaptive Vitest forks', () => {
  it.each([[2, 2], [4, 2], [8, 6], [10, 6], [16, 6]])(
    'uses %i CPUs to choose %i forks when RAM is ample', (cpus, expected) => {
      expect(resolveVitestMaxForks(cpus, '', AMPLE_MEM)).toBe(expected);
    },
  );

  it('caps default forks by physical RAM budget to prevent OOM on 16 GB machines', () => {
    expect(resolveVitestMaxForks(10, '', 16 * 1024 ** 3)).toBe(3);
    expect(resolveVitestMaxForks(10, '', 8 * 1024 ** 3)).toBe(2);
  });

  it.each(['1', '2', '8', '32', ' 3 '])('honors the exact positive integer override %s', value => {
    expect(resolveVitestMaxForks(10, value, 16 * 1024 ** 3)).toBe(Number(value));
  });

  it.each(['', ' ', '0', '-2', '2.5', '2workers', 'NaN', 'Infinity'])('falls back for invalid override %s', value => {
    expect(resolveVitestMaxForks(10, value, AMPLE_MEM)).toBe(6);
    expect(resolveVitestMaxForks(2, value, AMPLE_MEM)).toBe(2);
  });

  it('reads the environment when no explicit override is passed', () => {
    vi.stubEnv('VITEST_MAX_FORKS', '2');
    expect(resolveVitestMaxForks(16, undefined, AMPLE_MEM)).toBe(2);
    vi.stubEnv('VITEST_MAX_FORKS', undefined);
    expect(resolveVitestMaxForks(16, undefined, AMPLE_MEM)).toBe(6);
  });
});

describe('experience Chrome concurrency', () => {
  it.each([[1, 1], [2, 1], [4, 2], [7, 3], [8, 4], [10, 4], [16, 4]])(
    'uses %i CPUs to choose %i workers', (cpus, expected) => {
      expect(resolveExperienceConcurrency([], {}, cpus)).toBe(expected);
    },
  );

  it.each([['--concurrency', '3'], ['--concurrency=3']])('honors CLI option %j', (...argv) => {
    expect(resolveExperienceConcurrency(argv, { E2E_CONCURRENCY: '2' }, 16)).toBe(3);
  });

  it('finds a concurrency option among unrelated CLI options', () => {
    expect(resolveExperienceConcurrency(['--', '--other', '--concurrency', '2'], {}, 16)).toBe(2);
  });

  it('uses the environment override without a CLI option', () => {
    expect(resolveExperienceConcurrency([], { E2E_CONCURRENCY: '6' }, 4)).toBe(6);
  });

  it.each(['', ' ', '0', '-1', '1.5', '3workers', 'NaN', 'Infinity'])('falls back for invalid input %s', value => {
    expect(resolveExperienceConcurrency([], { E2E_CONCURRENCY: value }, 8)).toBe(4);
    expect(resolveExperienceConcurrency([`--concurrency=${value}`], {}, 8)).toBe(4);
  });

  it('uses the CPU fallback for a missing or invalid CLI value even with an env override', () => {
    expect(resolveExperienceConcurrency(['--concurrency'], { E2E_CONCURRENCY: '2' }, 8)).toBe(4);
    expect(resolveExperienceConcurrency(['--concurrency', '--other'], { E2E_CONCURRENCY: '2' }, 8)).toBe(4);
  });

  it.each([[12, 12], [3, 3], [1, 1], [0, 1], [-1, 1]])('clamps an override to task count %i', (tasks, expected) => {
    expect(resolveExperienceConcurrency(['--concurrency=99'], {}, 16, tasks)).toBe(expected);
  });

  it('also clamps the CPU default and environment override', () => {
    expect(resolveExperienceConcurrency([], {}, 16, 2)).toBe(2);
    expect(resolveExperienceConcurrency([], { E2E_CONCURRENCY: '6' }, 16, 2)).toBe(2);
  });
});

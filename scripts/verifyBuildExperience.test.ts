import { describe, expect, it } from 'vitest';
import { parseExperienceCliOptions, resolveExperienceConcurrency } from './verify-build-experience.mjs';

describe('parseExperienceCliOptions', () => {
  it('defaults to both games and resolves concurrency from available CPUs', () => {
    expect(parseExperienceCliOptions([], {}, 10)).toEqual({ gameFilter: 'all', concurrency: 4 });
  });

  it.each(['all', 'poe1', 'poe2'])('accepts both --game syntaxes for %s', game => {
    expect(parseExperienceCliOptions(['--game', game], {}, 6).gameFilter).toBe(game);
    expect(parseExperienceCliOptions([`--game=${game}`], {}, 6).gameFilter).toBe(game);
  });

  it('uses the final --game value', () => {
    expect(parseExperienceCliOptions(['--game', 'poe1', '--game=poe2'], {}, 6).gameFilter).toBe('poe2');
  });

  it('rejects missing and invalid games', () => {
    for (const args of [['--game'], ['--game', '--concurrency=2']]) {
      expect(() => parseExperienceCliOptions(args, {}, 6)).toThrow('Missing value for --game. Expected all|poe1|poe2.');
    }
    expect(() => parseExperienceCliOptions(['--game='], {}, 6)).toThrow('Invalid --game "". Expected all|poe1|poe2.');
    expect(() => parseExperienceCliOptions(['--game', 'POE2'], {}, 6)).toThrow('Invalid --game "POE2". Expected all|poe1|poe2.');
  });

  it('honors CLI and environment concurrency and caps workers to the selected scenarios', () => {
    expect(parseExperienceCliOptions(['--concurrency', '2'], {}, 6).concurrency).toBe(2);
    expect(parseExperienceCliOptions(['--concurrency=5'], { E2E_CONCURRENCY: '2' }, 6).concurrency).toBe(5);
    expect(parseExperienceCliOptions([], { E2E_CONCURRENCY: '7' }, 6).concurrency).toBe(7);
    expect(parseExperienceCliOptions([], { E2E_CONCURRENCY: '20' }, 6).concurrency).toBe(12);
    for (const game of ['poe1', 'poe2']) {
      expect(parseExperienceCliOptions([`--game=${game}`, '--concurrency=20'], {}, 6).concurrency).toBe(6);
    }
    expect(parseExperienceCliOptions(['--game=poe2', '--concurrency=20'], {}, 6, 3).concurrency).toBe(3);
  });
});

describe('resolveExperienceConcurrency', () => {
  it.each([[1, 1], [3, 1], [4, 2], [7, 3], [8, 4], [32, 4]])('uses half of %d CPUs, capped at four', (cpus, expected) => {
    expect(resolveExperienceConcurrency([], {}, cpus)).toBe(expected);
  });

  it('preserves fallback for missing or invalid explicit values', () => {
    for (const value of ['', 'NaN', '-2', '0', '1.5', 'Infinity']) {
      expect(resolveExperienceConcurrency([`--concurrency=${value}`], { E2E_CONCURRENCY: '1' }, 8)).toBe(4);
      expect(resolveExperienceConcurrency([], { E2E_CONCURRENCY: value }, 8)).toBe(4);
    }
    expect(resolveExperienceConcurrency(['--concurrency'], {}, 8)).toBe(4);
  });

  it('clamps explicit concurrency to the available task count with a minimum of one', () => {
    expect(resolveExperienceConcurrency(['--concurrency=16'], {}, 8, 2)).toBe(2);
    expect(resolveExperienceConcurrency([], { E2E_CONCURRENCY: '16' }, 8, 0)).toBe(1);
  });
});

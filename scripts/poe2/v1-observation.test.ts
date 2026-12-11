import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error Native E2E module intentionally needs no TypeScript loader.
import { observeUnchangedState, verifyRejectedSelection } from './v1-observation.mjs';

afterEach(() => vi.useRealTimers());

function rejection(mode: 'valid' | 'old-alert' | 'dropped-input' | 'wrong-option' | 'late-commit') {
  let alert = mode === 'old-alert';
  const state = { version: '1_0', activeSpec: 1, history: 0 };
  const select = vi.fn(async () => {
    if (mode === 'dropped-input') return undefined;
    if (mode === 'wrong-option') return { trusted: true, requested: false };
    alert = true;
    if (mode === 'late-commit') setTimeout(() => {
      state.version = '0_5'; state.activeSpec = 0; state.history++;
    }, 25);
    return { trusted: true, requested: true };
  });
  return { select, run: () => verifyRejectedSelection({
    hasAlert: async () => alert,
    snapshot: async () => ({ ...state }),
    select,
    rejected: async () => { if (!alert) throw Error('No fresh rejection'); },
    settled: (before: typeof state) => observeUnchangedState(() => ({ ...state }), before, () => true,
      (callback: () => void) => setTimeout(callback, 16), () => Date.now()),
  }) };
}

describe('browser rejection evidence protocol', () => {
  it('rejects a pre-existing alert before dispatching another action', async () => {
    const flow = rejection('old-alert');
    await expect(flow.run()).rejects.toThrow('old alert');
    expect(flow.select).not.toHaveBeenCalled();
  });

  it.each(['dropped-input', 'wrong-option'] as const)('does not accept %s as submitted input', async mode => {
    await expect(rejection(mode).run()).rejects.toThrow(/change event|not submitted/);
  });

  it('detects the reviewed 25ms delayed invalid version/spec/history commit', async () => {
    vi.useFakeTimers();
    const assertion = expect(rejection('late-commit').run()).rejects.toThrow('changed state during settlement');
    await vi.advanceTimersByTimeAsync(200);
    await assertion;
  });

  it('accepts a fresh rejection only after unchanged ready frames', async () => {
    vi.useFakeTimers();
    let completed = false;
    const result = rejection('valid').run().then(() => { completed = true; });
    await vi.advanceTimersByTimeAsync(144);
    expect(completed).toBe(false);
    await vi.advanceTimersByTimeAsync(32);
    await result;
    expect(completed).toBe(true);
  });

  it('times out if the app never becomes ready instead of accepting an old snapshot', async () => {
    vi.useFakeTimers();
    const pending = observeUnchangedState(() => 1, 1, () => false,
      (callback: () => void) => setTimeout(callback, 16), () => Date.now());
    const assertion = expect(pending).rejects.toThrow('did not settle');
    await vi.advanceTimersByTimeAsync(3100);
    await assertion;
  });
});

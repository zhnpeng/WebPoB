import { beforeEach, expect, it, vi } from 'vitest';
import { loadTimelessAnnotations } from './PassiveTreeCanvas';

const loaders = vi.hoisted(() => ({
  loadOfficialTimelessJewels: vi.fn(),
  loadTimelessLutBuffer: vi.fn(),
}));
vi.mock('@webpob/data', async original => ({ ...await original<typeof import('@webpob/data')>(), ...loaders }));
beforeEach(() => {
  loaders.loadOfficialTimelessJewels.mockReset().mockResolvedValue({});
  loaders.loadTimelessLutBuffer.mockReset().mockResolvedValue(new Uint8Array([1]));
});

it('contains background metadata failures and skips shard requests', async () => {
  loaders.loadOfficialTimelessJewels.mockRejectedValueOnce(new Error('offline'));
  await expect(loadTimelessAnnotations('poe1', () => ['one'])).resolves.toBe(false);
  expect(loaders.loadTimelessLutBuffer).not.toHaveBeenCalled();
});

it('waits for usable annotations even when a sibling shard times out', async () => {
  let finish!: (value: Uint8Array) => void;
  const pending = new Promise<Uint8Array>(resolve => { finish = resolve; });
  loaders.loadTimelessLutBuffer.mockRejectedValueOnce(new Error('timeout')).mockReturnValueOnce(pending);
  const refresh = vi.fn();
  const result = loadTimelessAnnotations('poe1', () => ['failed', 'usable']).then(refresh);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(refresh).not.toHaveBeenCalled();
  finish(new Uint8Array([1]));
  await result;
  expect(refresh).toHaveBeenCalledWith(false);
  loaders.loadTimelessLutBuffer.mockResolvedValueOnce(null);
  await expect(loadTimelessAnnotations('poe1', () => ['missing'])).resolves.toBe(false);
  await expect(loadTimelessAnnotations('poe1', () => ['usable'])).resolves.toBe(true);
});

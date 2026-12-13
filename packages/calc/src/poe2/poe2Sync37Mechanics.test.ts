import { describe, expect, it } from 'vitest';
import { ModDB } from '../modDb.js';
import { computePoe2MinionRevivalTime } from '../minionOffenceEngine.js';
import { resolveTrapMineLimit } from '../calcOffence.js';

const active = (id: string, skillTypes: string[] = [], tags: string[] = []) => ({ id, skillTypes, tags }) as any;

describe('PoE 2 Sync #37 runtime mechanics', () => {
  it('uses the 15 second companion revival baseline and scales revival speed', () => {
    const db = new ModDB();
    expect(computePoe2MinionRevivalTime('poe2', active('poe2_tamebeast'), db, 0, 0)).toBe(15);
    db.addMod({ name: 'MinionReviveSpeed', type: 'INC', value: 50, flags: 0, keywordFlags: 0, source: 'test' });
    expect(computePoe2MinionRevivalTime('poe2', active('poe2_tamebeast'), db, 0, 0)).toBe(10);
  });

  it('honours explicit normal minion revival overrides', () => {
    const db = new ModDB();
    db.addMod({ name: 'BaseReviveTime', type: 'OVERRIDE', value: 12, flags: 0, keywordFlags: 0, source: 'test' });
    expect(computePoe2MinionRevivalTime('poe2', active('poe2_skeletalwarrior', ['CreatesMinion', 'HasReservation']), db, 0, 0)).toBe(12);
  });

  it('does not create a revival timer for ordinary skills', () => {
    expect(computePoe2MinionRevivalTime('poe2', active('poe2_fireball', ['Spell']), new ModDB(), 0, 0)).toBeUndefined();
  });

  it('keeps absent PoE 2 trap/mine constants at zero', () => {
    expect(resolveTrapMineLimit('poe2', undefined, undefined)).toBe(0);
    expect(resolveTrapMineLimit('poe2', 4, undefined)).toBe(4);
    expect(resolveTrapMineLimit('poe1', undefined, 0)).toBe(15);
  });
});

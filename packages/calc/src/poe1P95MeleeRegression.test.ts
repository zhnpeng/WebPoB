import { describe, expect, it } from 'vitest';
import { ModDB } from './modDb.js';
import { parseModLines } from './modParser.js';

describe('PoE 1 on-hit Onslaught cadence', () => {
  it('requires a removable Endurance Charge even when hit recently', () => {
    const db = new ModDB();
    db.addMods(parseModLines(['You gain Onslaught for 5 seconds per Endurance Charge when Hit'], 'Synthetic', { game: 'poe1' }));
    db.setCondition('BeenHitRecently', true);
    db.setMultiplier('EnduranceCharge', 4);
    db.setMultiplier('RemovableEnduranceCharge', 0);
    expect(db.flag('Onslaught')).toBe(false);
    db.setMultiplier('RemovableEnduranceCharge', 1);
    expect(db.flag('Onslaught')).toBe(true);
    db.setCondition('BeenHitRecently', false);
    expect(db.flag('Onslaught')).toBe(false);
  });
});

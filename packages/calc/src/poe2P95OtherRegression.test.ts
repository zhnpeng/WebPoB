import { xmlToBuild } from '@webpob/codec';
import { beforeAll, describe, expect, it } from 'vitest';
import { calculateBuild } from './index.js';
import { registerOracleData, snapshots } from './oracleTestFixtures.js';

describe('PoE 2 curse priority and added spell damage', () => {
  beforeAll(registerOracleData);

  it('uses the curse aura when a self-cast hex competes for its slot', () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe2_p95_other_blasphemy_curse_priority')!.xml);
    const curseAura = build.skills.find(group => group.gems.some(gem => gem.gemId === 'poe2_blasphemy'))!;
    const withAura = calculateBuild(build).offence.hitDps;
    curseAura.enabled = false;
    const withDespair = calculateBuild(build).offence.hitDps;
    const despair = build.skills.find(group => group.gems.some(gem => gem.gemId === 'poe2_despair'))!;
    despair.enabled = false;
    const withoutCurses = calculateBuild(build).offence.hitDps;
    expect(withAura).toBe(withoutCurses);
    expect(withDespair).toBeGreaterThan(withAura);
  });

  it('adds Flame Wall damage at the default spell base multiplier', () => {
    const build = xmlToBuild(snapshots.find(s => s.id === 'poe2_p95_other_spell_added_damage')!.xml);
    build.config.enemyFireResist = 0;
    const withFlameWall = calculateBuild(build).offence.damageByType.Fire;
    build.skills.find(group => group.gems.some(gem => gem.gemId === 'poe2_flamewall'))!.enabled = false;
    const withoutFlameWall = calculateBuild(build).offence.damageByType.Fire;
    expect(withFlameWall).toMatchObject({ min: 27, max: 41 });
    expect(withoutFlameWall).toMatchObject({ min: 0, max: 0 });
  });
});

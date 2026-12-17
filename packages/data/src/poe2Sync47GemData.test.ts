import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { registerGemsData, type CompactGemsPayload } from './treeLoader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../../apps/web/public/data');

function readJson<T>(relPath: string): T {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, relPath), 'utf8')) as T;
}

describe('PoE 2 1.0 Sync 47 gem data contract (baseFlags inference #2750)', () => {
  const payload = readJson<CompactGemsPayload>('poe2-gems.json');
  const byId = new Map(payload.gems.map((g) => [g.id, g]));
  const hydrated = registerGemsData('poe2', payload);
  const hydratedById = new Map(hydrated.map((g) => [g.id, g]));

  it('preserves exact 1,366 catalog count, pre1Gems, and hydrates cleanly', () => {
    expect(payload.count).toBe(1366);
    expect(payload.gems).toHaveLength(1366);
    expect(hydrated).toHaveLength(1366);
    expect(payload.pre1Gems).toHaveLength(1);
    expect(payload.pre1Gems?.[0]?.id).toBe('poe2_ascendancypoisonousconcoction');
  });

  it('Charged Slash: syncs exact 3-part baseFlags (Base & Readied Spin melee+area; Projectiles projectile-only)', () => {
    const compact = byId.get('poe2_chargedslash')!;
    expect(compact.parts).toHaveLength(3);

    const [p1, p2, p3] = compact.parts!;
    expect(p1!.name).toBe('Base');
    expect(p1!.attack).toBe(true);
    expect(p1!.melee).toBe(true);
    expect(p1!.area).toBe(true);
    expect(p1!.projectile).toBeUndefined();
    expect(p1!.spell).toBeUndefined();
    expect(p1!.hit).toBeUndefined();

    expect(p2!.name).toBe('Readied Spin');
    expect(p2!.attack).toBe(true);
    expect(p2!.melee).toBe(true);
    expect(p2!.area).toBe(true);
    expect(p2!.projectile).toBeUndefined();
    expect(p2!.spell).toBeUndefined();
    expect(p2!.hit).toBeUndefined();

    expect(p3!.name).toBe('Projectiles');
    expect(p3!.attack).toBe(true);
    expect(p3!.projectile).toBe(true);
    expect(p3!.melee).toBeUndefined();
    expect(p3!.area).toBeUndefined();
    expect(p3!.spell).toBeUndefined();
    expect(p3!.hit).toBeUndefined();

    const hyd = hydratedById.get('poe2_chargedslash')!;
    expect(hyd.parts).toHaveLength(3);
    expect(hyd.parts![0]).toMatchObject({ name: 'Base', attack: true, melee: true, area: true });
    expect(hyd.parts![0]!.projectile).toBeUndefined();
    expect(hyd.parts![1]).toMatchObject({ name: 'Readied Spin', attack: true, melee: true, area: true });
    expect(hyd.parts![1]!.projectile).toBeUndefined();
    expect(hyd.parts![2]).toMatchObject({ name: 'Projectiles', attack: true, projectile: true });
    expect(hyd.parts![2]!.melee).toBeUndefined();
    expect(hyd.parts![2]!.area).toBeUndefined();
  });

  it('Falling Thunder: keeps exact 2-part flags (Melee attack+melee+area, Projectile attack+projectile)', () => {
    const compact = byId.get('poe2_fallingthunder')!;
    expect(compact.parts).toHaveLength(2);

    const [melee, proj] = compact.parts!;
    expect(melee!.name).toBe('Melee');
    expect(melee!.attack).toBe(true);
    expect(melee!.melee).toBe(true);
    expect(melee!.area).toBe(true);
    expect(melee!.projectile).toBeUndefined();

    expect(proj!.name).toBe('Projectile');
    expect(proj!.attack).toBe(true);
    expect(proj!.projectile).toBe(true);
    expect(proj!.melee).toBeUndefined();
    expect(proj!.area).toBeUndefined();

    const hyd = hydratedById.get('poe2_fallingthunder')!;
    expect(hyd.parts![0]).toMatchObject({ name: 'Melee', attack: true, melee: true, area: true });
    expect(hyd.parts![1]).toMatchObject({ name: 'Projectile', attack: true, projectile: true });
    expect(hyd.parts![1]!.melee).toBeUndefined();
    expect(hyd.parts![1]!.area).toBeUndefined();
  });

  it('Spear of Solaris: marks Ignited Ground (part 3) fakeHit without flagging Impact or Pulse', () => {
    const compact = byId.get('poe2_spearofsolaris')!;
    expect(compact.parts).toHaveLength(3);
    expect(compact.parts![0]!.name).toBe('Impact');
    expect(compact.parts![0]!.sdata?.fakeHit).toBeUndefined();
    expect(compact.parts![1]!.name).toBe('Pulse');
    expect(compact.parts![1]!.sdata?.fakeHit).toBeUndefined();
    expect(compact.parts![2]!.name).toBe('Ignited Ground');
    expect(compact.parts![2]!.sdata?.fakeHit).toBe(true);

    const hyd = hydratedById.get('poe2_spearofsolaris')!;
    expect(hyd.parts![0]!.skillData?.fakeHit).toBeUndefined();
    expect(hyd.parts![1]!.skillData?.fakeHit).toBeUndefined();
    expect(hyd.parts![2]!.skillData?.fakeHit).toBe(true);
  });

  it('Essence Drain & Soulrend: omit hit on Projectile part 1 and set explicit hit=false on DoT part 2', () => {
    for (const [id, expectPart2Projectile] of [
      ['poe2_essencedrain', true],
      ['poe2_soulrend', undefined],
    ] as const) {
      const compact = byId.get(id)!;
      expect(compact.parts, id).toHaveLength(2);
      expect(compact.parts![0]!.name, `${id}:p1`).toBe('Projectile');
      expect(compact.parts![0]!.spell, `${id}:p1`).toBe(true);
      expect(compact.parts![0]!.projectile, `${id}:p1`).toBe(true);
      expect(compact.parts![0]!.hit, `${id}:p1`).toBeUndefined();

      expect(compact.parts![1]!.name, `${id}:p2`).toBe('Damage over Time');
      expect(compact.parts![1]!.spell, `${id}:p2`).toBe(true);
      expect(compact.parts![1]!.projectile, `${id}:p2`).toBe(expectPart2Projectile);
      expect(compact.parts![1]!.hit, `${id}:p2`).toBe(false);

      const hyd = hydratedById.get(id)!;
      expect(hyd.parts![0]!.hit, `${id}:hyd:p1`).toBeUndefined();
      expect(hyd.parts![1]!.hit, `${id}:hyd:p2`).toBe(false);
    }
  });

  it('Gas Arrow & Incinerate: preserve fakeHit parity for ailment-only stat sets', () => {
    const gas = byId.get('poe2_gasarrow')!;
    expect(gas.parts).toHaveLength(3);
    expect(gas.parts![0]!.name).toBe('Arrow');
    expect(gas.parts![0]!.sdata?.fakeHit).toBeUndefined();
    expect(gas.parts![1]!.name).toBe('Gas Cloud');
    expect(gas.parts![1]!.sdata?.fakeHit).toBe(true);
    expect(gas.parts![2]!.name).toBe('Explosion');
    expect(gas.parts![2]!.sdata?.fakeHit).toBeUndefined();

    const gasHyd = hydratedById.get('poe2_gasarrow')!;
    expect(gasHyd.parts![0]!.skillData?.fakeHit).toBeUndefined();
    expect(gasHyd.parts![1]!.skillData?.fakeHit).toBe(true);
    expect(gasHyd.parts![2]!.skillData?.fakeHit).toBeUndefined();

    const inc = byId.get('poe2_incinerate')!;
    expect(inc.sdata?.fakeHit).toBe(true);
    expect(inc.parts?.[0]?.sdata?.fakeHit).toBe(true);
    expect(inc.parts?.[1]?.sdata?.fakeHit).toBe(true);

    const candle = byId.get('poe2_candlemakersincinerate')!;
    expect(candle.sdata?.fakeHit).toBe(true);
  });

  it('Explosive Shot: resolves firing skill (not Ammo reload) and remains a hitting attack with Projectile & Explosion parts', () => {
    const compact = byId.get('poe2_explosiveshot')!;
    expect(compact.hit).toBeUndefined();
    expect(compact.parts).toHaveLength(2);
    expect(compact.parts![0]).toMatchObject({ name: 'Projectile', attack: true, projectile: true });
    expect(compact.parts![0]!.hit).toBeUndefined();
    expect(compact.parts![0]!.area).toBeUndefined();
    expect(compact.parts![1]).toMatchObject({ name: 'Explosion', attack: true, projectile: true, area: true });
    expect(compact.parts![1]!.hit).toBeUndefined();

    const hyd = hydratedById.get('poe2_explosiveshot')!;
    expect(hyd.hit).toBeUndefined();
    expect(hyd.parts![0]!.hit).toBeUndefined();
    expect(hyd.parts![1]!.hit).toBeUndefined();

    // Pure ammo-reload skill (Basic Bolt / UnloadAmmoPlayer) explicitly sets hit=false
    expect(byId.get('poe2_unloadammoplayer')?.hit).toBe(false);
    expect(hydratedById.get('poe2_unloadammoplayer')?.hit).toBe(false);
  });

  it('Haemocrystals: links TriggeredHaemocrystalsPlayer in additionalGrantedEffectIds', () => {
    const compact = byId.get('poe2_haemocrystalssupport')!;
    expect(compact.additionalGrantedEffectIds).toEqual(['TriggeredHaemocrystalsPlayer']);

    const hyd = hydratedById.get('poe2_haemocrystalssupport')!;
    expect(hyd.additionalGrantedEffectIds).toEqual(['TriggeredHaemocrystalsPlayer']);
  });
});

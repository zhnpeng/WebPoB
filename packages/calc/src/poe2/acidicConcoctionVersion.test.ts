import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { xmlToBuild } from '@webpob/codec';
import {
  getGemById, getGemsForGame, hydrateCompactTree, registerGemsData, registerTreeData,
  setLatestTreeVersion, type CompactGemsPayload, type CompactTreePayload,
} from '@webpob/data';
import { calculateBuild } from '../index.js';
import { acidicConcoctionUnarmedBase } from './acidicConcoction.js';
import { resolveActiveSkillPartAndStats } from '../multiPartAndMetaRuntime.js';

const data = <T>(file: string): T => JSON.parse(readFileSync(
  new URL(`../../../../apps/web/public/data/${file}`, import.meta.url), 'utf8'));
const id = 'poe2_ascendancypoisonousconcoction';

beforeAll(() => {
  for (const version of ['0_5', '1_0']) {
    registerTreeData(hydrateCompactTree(data<CompactTreePayload>(`poe2-tree-${version}.json`)));
  }
  setLatestTreeVersion('poe2', '1_0');
  registerGemsData('poe2', data<CompactGemsPayload>('poe2-gems.json'));
});

describe('Acidic Concoction tree version isolation', () => {
  it.each(['acidic_burst', 'flask'])('keeps historical %s within 0.5% of its verified result', part => {
    const snapshots = JSON.parse(readFileSync(new URL(
      '../../../../fixtures/oracle/snapshots.json', import.meta.url,
    ), 'utf8')).snapshots as Array<{ id: string; xml: string; oracle: { CombinedDPS: number } }>;
    const snapshot = snapshots.find(s => s.id === `poe2_v05_acidic_concoction_${part}_l20`)!;
    expect(snapshot).toBeDefined();
    const result = calculateBuild(xmlToBuild(snapshot.xml)).offence.totalDps;
    const expected = snapshot.oracle.CombinedDPS;
    expect(expected).toBeGreaterThan(0);
    expect(Math.abs(result - expected) / expected).toBeLessThanOrEqual(0.005);
  });
  it('resolves historical aliases and the displayed catalog to the same original definition', () => {
    const current = getGemById('poe2', id, '1_0')!;
    expect(current.parts?.map(p => p.name)).toEqual(['Flask', 'Gas Cloud', 'Explosion']);
    expect(current.attackDamageMultiplierPct).toBe(281);
    expect(current.skillTypes).toContain('Duration');
    for (const version of ['0_5', 'v0.5', '0-4']) {
      const catalog = getGemsForGame('poe2', version);
      const old = getGemById('poe2', 'AcidicConcoctionPlayer', version)!;
      expect(catalog.filter(g => g.id === id)).toHaveLength(1);
      expect(catalog.find(g => g.id === id)).toBe(old);
      expect(getGemById('poe2', 'PoisonousConcoctionPlayer', version)).toBe(old);
      expect(old.parts?.map(p => p.name)).toEqual(['Flask', 'Acidic Burst']);
      const burst = { instanceId: 'old-burst', gemId: id, enabled: true, quality: 0, level: 20, statSetIndex: 2 };
      const part = resolveActiveSkillPartAndStats(old, burst, { id: 'old-group', label: '', enabled: true, gems: [burst] }, 20);
      expect(part.partName).toBe('Acidic Burst');
      expect(part.attackDamageMultiplierPct).toBe(185);
      expect(old.attackDamageMultiplierPct).toBe(185);
      expect(old.skillTypes).not.toContain('Duration');
      expect(old.compiledMods?.some(m => m.name === 'CannotPoison')).toBe(true);
      expect(old.description?.en).toContain('acidic burst');
      expect(old.description?.zh).toContain('酸性爆发');
      expect(old.description?.zhTw).toContain('酸性爆發');
      expect(getGemById('poe2', id)).toBe(current);
    }
    expect(getGemsForGame('poe1', '0_5')).toBe(getGemsForGame('poe1'));
  });

  it('uses the default tree only when the build omits the version', () => {
    setLatestTreeVersion('poe2', '0_5');
    try {
      expect(getGemById('poe2', id)?.parts).toHaveLength(2);
      expect(getGemById('poe2', id, '1.0')?.parts).toHaveLength(3);
    } finally {
      setLatestTreeVersion('poe2', '1_0');
    }
  });

  it('switches the same imported Flask between versions while preserving the common unarmed base', () => {
    const build = xmlToBuild(`<PathOfBuilding2>
      <Build level="90" className="Ranger" ascendClassName="Pathfinder" mainSocketGroup="1"/>
      <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="50459"/></Tree>
      <Skills><Skill enabled="true"><Gem skillId="AcidicConcoctionPlayer" level="20" quality="0" enabled="true"/></Skill></Skills>
    </PathOfBuilding2>`);
    const dps: number[] = [];
    for (const treeVersion of ['0_5', '1_0', '0_5']) {
      build.tree.treeVersion = treeVersion;
      const base = acidicConcoctionUnarmedBase(build, { id }, false);
      expect(base).toEqual({ physicalMin: 2, physicalMax: 5 });
      const offence = calculateBuild(build).offence;
      expect(offence.mainSkillName.en).toBe('Acidic Concoction');
      dps.push(offence.hitDps);
    }
    expect(dps[1]).toBeCloseTo(575.42, 1);
    expect(dps[0]).toBeGreaterThan(0);
    expect(dps[1]).toBeGreaterThan(dps[0]!);
    expect(dps[2]).toBe(dps[0]);
  });
});

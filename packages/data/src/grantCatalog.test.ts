import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { registerGemsData, type CompactGemsPayload } from './treeLoader.js';
import { getGemById } from './gems.js';

describe('runtime grant catalogs', () => {
  it.each([37, '37', '', '  '])('diagnoses malformed embedded skill type %j', token => {
    const payload = JSON.parse(readFileSync(new URL('../../../apps/web/public/data/poe1-gems.json', import.meta.url),
      'utf8')) as CompactGemsPayload;
    const bane = payload.gems.find(gem => gem.id === 'poe1_banealtx')!;
    bane.grants![1]!.effect!.excTypes = [token as string];
    expect(() => registerGemsData('poe1', { ...payload, gems: [bane] })).toThrow(
      'Invalid symbolic SkillType in poe1_supportdarkritualaltx.excTypes');
  });

  for (const game of ['poe1', 'poe2'] as const) {
    it(`resolves every ${game} grant locally without slot holes`, () => {
      const payload = JSON.parse(readFileSync(new URL(`../../../apps/web/public/data/${game}-gems.json`, import.meta.url), 'utf8')) as CompactGemsPayload;
      for (const entry of [...payload.gems, ...payload.pre1Gems ?? []]) {
        const grants = [...entry.grants ?? [], ...entry.grantVariants?.flatMap(v => v.grants) ?? []];
        for (const effect of [entry, ...grants.map(g => g.effect)]) {
          if (!effect) continue;
          for (const key of ['stypes', 'mstypes', 'reqTypes', 'excTypes', 'addTypes'] as const) {
            if (effect[key] === undefined) continue;
            expect(effect[key]!.every(t => typeof t === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(t)),
              effect.id + '.' + key).toBe(true);
          }
        }
      }
      const gems = registerGemsData(game, payload);
      const records = gems.filter(gem => gem.grants);
      const catalog = records.flatMap(def => [def, ...(def.grantVariants ?? []).map(v => ({ ...def, ...v }))]);
      // The public picker omits the placeholder Soul Crystal: {0}.
      expect(new Set(catalog.map(g => g.gemKey)).size).toBe(game === 'poe1' ? 886 : 1245);
      const failures: string[] = [];
      for (const def of catalog) {
        const grants = def.grants!;
        for (const [index, g] of grants.entries()) {
          const target = g.origin === 'primary' ? def : g.effect ??
            getGemById(game, game + '_' + g.effectId.toLowerCase()) ?? getGemById(game, g.effectId);
          if (g.slot !== index + 1 || target?.game !== game || !target.id.startsWith(game + '_') ||
              (g.origin !== 'primary' && target.id === def.id) ||
              (g.baseEffectId && !grants.some(x => x.effectId === g.baseEffectId)) ||
              (g.reservationRef && !grants.some(x => x.effectId === g.reservationRef))) {
            failures.push(def.id + '/' + g.effectId);
          }
        }
      }
      expect(failures).toEqual([]);
      const grants = (name: string) => records.find(d => d.name.en === name)!.grants!;
      if (game === 'poe1') {
        const bane = grants('Bane of Condemnation')[1]!.effect!;
        expect(bane.requireSkillTypes).toEqual(['AppliesCurse', 'Hex', 'AND']);
        expect(bane.addSkillTypes).toEqual(['Triggered', 'SupportedByBane']);
        expect(records.filter(g => g.grants!.some(x => x.vaal))).toHaveLength(102);
        expect(grants('Vaal Arc').map(g => g.global)).toEqual([true, false]);
        expect(grants('Vaal Haste').map(g => g.global)).toEqual([true, true]);
        expect(grants('Vaal Reap of Butchery')[1]?.effectId).toBe('ReapAltX');
        expect(grants('Vaal Domination')[1]?.effectId).toBe('DominatingBlow');
      } else {
        expect(grants('Accelerated Growth').map(g => g.effectId)).toEqual([
          'SupportExplosiveGrowthPlayer', 'TriggeredExplosiveGrowthPlayer', 'TriggeredExplosiveGrowthAttackPlayer',
        ]);
        expect(grants('Savage Fury').map(g => [g.effectId, g.global])).toEqual([
          ['SavageFuryPlayer', false], ['SavageFuryActivePlayer', true],
        ]);
        expect(grants('Barbs I')[1]?.effectId).toBe('TriggeredBarbsPlayer');
        expect(grants('War Banner').map(g => g.origin)).toEqual(['additional', 'primary']);
        expect(Math.max(...records.map(g => g.grants!.length))).toBe(5);
        expect(catalog.find(g => g.variantId === 'ByrnabasTornadoLightning')?.grants?.[1]?.effectId)
          .toBe('ByrnabasLightningPlayer');
      }
    });
  }
});

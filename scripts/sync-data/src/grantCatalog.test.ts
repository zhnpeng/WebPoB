import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { mergeExportedLuaGems } from './exportFromLua.js';
import { indexExportedLuaGems, resolveExportedLuaGemRecord } from './gemExportIdentity.js';

it('preserves symbolic postfix expressions and the explosion stat set on export', () => {
  const catalog = (game: string) => JSON.parse(readFileSync(new URL(
    `../../../apps/web/public/data/${game}-gems.json`, import.meta.url), 'utf8')).gems;
  const bane = catalog('poe1').find((gem: { id: string }) => gem.id === 'poe1_banealtx');
  expect(bane.grants[1].effect).toMatchObject({
    reqTypes: ['AppliesCurse', 'Hex', 'AND'],
    excTypes: ['Trapped', 'RemoteMined', 'SummonsTotem', 'AuraAffectsEnemies', 'InbuiltTrigger'],
    addTypes: ['Triggered', 'SupportedByBane'],
  });
  const parent = catalog('poe2').find((gem: { id: string }) => gem.id === 'poe2_blackpowderblitzreservation');
  const explosion = parent.grants[0].effect;
  for (const level of [explosion, ...Object.values(explosion.ls)]) {
    expect(level.st).toContain('100% chance to Ignite');
    expect(level.st).not.toContain('1% chance to Ignite');
    expect(level.cmods).toContainEqual({ n: 'EnemyIgniteChance', t: 'BASE', v: 100 });
  }
});

it('keeps derived variants sharing both a game id and primary effect independent of input order', () => {
  const variants = ['', 'AltX', 'AltY'].map(suffix => ({
    gemId: 'SkillGemVaalExample' + suffix, gameId: 'SkillGemVaalExample',
    variantId: 'VaalExample' + suffix, grantedEffectId: 'VaalExample',
    en: 'Example', sup: 0, snapshotIncomplete: true,
    grants: [{ slot: 1, effectId: 'VaalExample' }, { slot: 2, effectId: 'Example' + suffix }],
  }));
  for (const order of [variants, [...variants].reverse()]) {
    const records = Object.fromEntries(order.map(row => [row.gemId, row]));
    const index = indexExportedLuaGems(records);
    expect(index.byIdentity.has('vaalexample')).toBe(false);
    for (const row of variants) {
      expect(resolveExportedLuaGemRecord({ gameId: row.gameId, variantId: row.variantId }, index)).toBe(row);
      const entry = { id: row.variantId, cat: 'active' as const, en: 'Localized', zh: '测试', tags: [],
        color: 'red' as const, altIds: [row.gemId], ls: { 1: { am: 100 } }, additionalGrantedEffectIds: ['legacy'] };
      expect(mergeExportedLuaGems([entry], records, 'poe1')[0]).toEqual({
        ...entry, gemKey: row.gemId, variantId: row.variantId, grants: row.grants,
      });
    }
  }
});

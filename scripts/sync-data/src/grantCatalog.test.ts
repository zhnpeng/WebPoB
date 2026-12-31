import { expect, it } from 'vitest';
import { mergeExportedLuaGems } from './exportFromLua.js';
import { indexExportedLuaGems, resolveExportedLuaGemRecord } from './gemExportIdentity.js';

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

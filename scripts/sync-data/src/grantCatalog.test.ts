import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { resolveLuaCacheDir } from './exportGuard.js';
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

// Exercise the exporter itself without booting the upstream UI or writing catalogs.
const cache = resolveLuaCacheDir(fileURLToPath(new URL('../../../', import.meta.url)));
const lua = process.env.LUAJIT_BIN ?? join(cache, 'luajit-src/src/luajit');
const exporter = readFileSync(new URL('../lua/export_pob_data.lua', import.meta.url), 'utf8');
function runHelpers(test: string) {
  const helpers = exporter.slice(exporter.indexOf('local function extractLevelSnapshot('),
    exporter.indexOf('local function exportPoe2Compatibility('));
  return execFileSync(lua, ['-e', `
    local game, isPoe2 = "poe2", true
    local SkillType = { OldHit = 1, Hit = 1, ZAlias = 2, Alias = 2, AND = 3, OldStrike = 4, Strike = 4 }
    local data, calcLib = {}, {}
    ${helpers}
    ${test}
  `], { encoding: 'utf8' }).trim();
}

it.skipIf(process.env.WEBPOB_LIVE_LUAJIT !== '1' || !existsSync(lua))('rejects unknown SkillTypes, resolves aliases and preserves repeated operands', () => {
  expect(runHelpers(`
    local ok, err = pcall(typeNames, { 999 }, true)
    assert(not ok and err:find("Unknown poe2 SkillType: 999", 1, true))
    print(table.concat(typeNames({ 1, 1, 3, 4, 3 }, true), ","))
    print(table.concat(typeNames({ [2] = true, [4] = true, [1] = true }), ","))
  `)).toBe('Hit,Hit,AND,Strike,AND\nAlias,Hit,Strike');
});

it.skipIf(process.env.WEBPOB_LIVE_LUAJIT !== '1' || !existsSync(lua))('appends always_ignite and independent compiled modifiers on the same level', () => {
  expect(runHelpers(`
    function calcLib.buildSkillInstanceStats()
      return { always_ignite = 1, spell_cast_time_cannot_be_modified = 1,
        action_attack_or_cast_time_uses_animation_length = 1,
        ["support_stronger_ignites_hit_damage_+%_final"] = -20,
        ["support_stronger_ignites_ignite_effect_+%_final"] = 40 }
    end
    local snapshot = extractLevelSnapshot({}, {}, 20)
    for _, mod in ipairs(snapshot.cmods) do print(mod.n .. "=" .. tostring(mod.v)) end
  `)).toBe('EnemyIgniteChance=100\nCooldownDoesNotLimitSkillSpeed=true\nDamage=-20\nAilmentMagnitude=40');
});

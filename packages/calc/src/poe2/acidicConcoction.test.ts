import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  hydrateCompactTree, registerGemsData, resolveGemFromPobRef, resolvePassiveUnlockSet,
  type CompactGemsPayload, type CompactTreePayload,
} from '@webpob/data';
import { resolveActiveSkillPartAndStats } from '../multiPartAndMetaRuntime.js';
import { acidicConcoctionUnarmedBase } from './acidicConcoction.js';

const data = <T>(file: string): T => JSON.parse(readFileSync(
  new URL(`../../../../apps/web/public/data/${file}`, import.meta.url), 'utf8'));
const tree = hydrateCompactTree(data<CompactTreePayload>('poe2-tree-1_0.json'));
const id = 'poe2_ascendancypoisonousconcoction';

beforeAll(() => {
  registerGemsData('poe2', data<CompactGemsPayload>('poe2-gems.json'));
});

// PoB2 1.0 export d6633d6424, src/TreeData/1_0/tree.lua and src/Data/Skills/other.lua.
describe('Pathfinder Acidic Concoction (#26)', () => {
  it('uses the Ranger fallback only for this unarmed PoE 2 attack', () => {
    const ranger = { game: 'poe2', classId: 'Ranger', tree: { treeVersion: '1_0' } } as const;
    expect(acidicConcoctionUnarmedBase(ranger, { id }, false)).toEqual({ physicalMin: 2, physicalMax: 5 });
    expect(acidicConcoctionUnarmedBase(ranger, { id }, true)).toBeUndefined();
    expect(acidicConcoctionUnarmedBase(ranger, { id: 'poe2_ascendancybleedingconcoction' }, false)).toBeUndefined();
    expect(acidicConcoctionUnarmedBase({ ...ranger, classId: 'Warrior' }, { id }, false)).toBeUndefined();
    expect(acidicConcoctionUnarmedBase({ ...ranger, game: 'poe1' }, { id }, false)).toBeUndefined();
  });

  it('unlocks Acidic Concoction only as an effect of the allocated Brew Concoction parent', () => {
    const options = tree.nodes[57141]!.variantEffects!;
    expect(options.map(v => v.id)).toEqual([38004, 18940, 56618, 58379, 9710]);
    for (const option of options) {
      expect(tree.nodes[option.id]).toBeUndefined();
      expect(option.stats).toEqual([`Grants Skill: ${option.name.en}`]);
      expect(option.statsZh).toEqual([`赋予技能：${option.name.zh}`]);
      expect(option.statsZhTw).toEqual([`賦予技能：${option.name.zhTw}`]);
      const selected = resolvePassiveUnlockSet(tree, new Set([57141]), { 57141: String(option.id) }, 'Pathfinder');
      expect(selected.has(58379)).toBe(option.id === 58379);
    }
    expect(resolvePassiveUnlockSet(tree, new Set([58379]), { 57141: '58379' }, 'Pathfinder').has(58379)).toBe(false);
    expect(resolvePassiveUnlockSet(tree, new Set([57141]), { 57141: '58379' }, 'Deadeye').has(58379)).toBe(false);
  });

  it('resolves the original gem ID and describes the new poison transformation in all locales', () => {
    const gem = resolveGemFromPobRef('poe2', { skillId: 'AcidicConcoctionPlayer' })!;
    expect(gem.id).toBe(id);
    expect(resolveGemFromPobRef('poe2', { variantId: 'AscendancyPoisonousConcoction' })?.id).toBe(id);
    expect(gem.name).toEqual({ en: 'Acidic Concoction', zh: '酸性灵药', zhTw: '酸性靈藥' });
    expect(tree.nodes[57141]!.variantEffects!.find(v => v.id === 58379)!.name).toEqual(gem.name);
    expect(gem.description?.en).toContain('Necrotic Poison');
    expect(gem.description?.zh).toContain('腐化中毒');
    expect(gem.description?.zhTw).toContain('壞死劇毒');
    expect(gem.skillTypes).toEqual(expect.arrayContaining(['Hit', 'Duration', 'CreatesGasCloud', 'CreatesGroundEffect']));
  });

  it.each([
    [1, 9, 14, 90, 160, 180],
    [20, 256, 384, 281, 653, 735],
    [40, 742, 1113, 745, 2896, 3258],
  ])('keeps each stat set independent at level %i', (level, min, max, flask, cloud, explosion) => {
    const gem = resolveGemFromPobRef('poe2', { skillId: 'AcidicConcoctionPlayer' })!;
    const parts = [1, 2, 3].map(statSetIndex => {
      const instance = { instanceId: 'acid', gemId: id, enabled: true, quality: 0, level, statSetIndex };
      return resolveActiveSkillPartAndStats(gem, instance, { id: 'g', label: '', enabled: true, gems: [instance] }, level);
    });
    expect(parts.map(p => p.partName)).toEqual(['Flask', 'Gas Cloud', 'Explosion']);
    expect(parts.map(p => p.attackDamageMultiplierPct)).toEqual([flask, cloud, explosion]);
    expect(parts.map(p => p.projectile)).toEqual([true, false, false]);
    expect(parts[1]!.skillData).toMatchObject({ duration: 6, radius: 15 });
    for (const part of parts) {
      const mods = Object.fromEntries(part.compiledMods.map(m => [m.name, m.value]));
      expect(mods).toMatchObject({ PhysicalMin: min, PhysicalMax: max });
      expect(mods.CannotPoison).toBeUndefined();
      // The 1.0 cloud sustains a single Necrotic Poison while occupied. It does
      // not grant 100% ordinary on-hit chance for every repeated attack.
      expect(mods.PoisonChance).toBeUndefined();
      expect(part.skillData.poisonsWithoutHit).toBe(part.partIndex === 2 ? true : undefined);
      expect(part.skillData.necroticPoisonCloudMaxStacks).toBe(part.partIndex === 2 ? 1 : undefined);
      expect(mods.SkillPhysicalDamageConvertToFire).toBe(part.partIndex === 3 ? 100 : undefined);
    }
  });
});

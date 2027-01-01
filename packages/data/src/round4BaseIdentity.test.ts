import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { getBaseItemStats, registerBaseItems } from './baseItems.js';
import { resolvePoe2BaseEvasion } from './treeLoader.js';

beforeAll(() => {
  registerBaseItems(JSON.parse(readFileSync(new URL('../../../apps/web/public/data/poe2-bases.json', import.meta.url), 'utf8')));
});

it.each([
  ['Thunderstep', 'Studded Boots', 'Boots/FourBootsDex4', 102, 186],
  ["Calgyra's Arc", 'Ornate Buckler', 'Shields/FourShieldDex11', 124, 148],
] as const)('resolves %s without changing the name-only catalog', (name, baseName, nativeId, evasion, generic) => {
  const unique = { name, baseName, rarity: 'UNIQUE' as const };
  const baseTypeId = 'Metadata/Items/Armours/' + nativeId;
  expect(resolvePoe2BaseEvasion(unique)).toBe(evasion);
  expect(resolvePoe2BaseEvasion({ ...unique, rarity: 'RARE' })).toBeUndefined();
  expect(resolvePoe2BaseEvasion({ ...unique, baseTypeId, rarity: 'RARE' })).toBe(evasion);
  expect(resolvePoe2BaseEvasion({ ...unique, baseTypeId: baseTypeId + 'Endgame' })).toBeUndefined();
  expect(getBaseItemStats(baseName, 0, 'poe2')?.armour?.evasion).toBe(generic);
});

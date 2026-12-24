import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { createEmptyBuild, getUniquesForGame, instantiateUniqueItem, registerUniques } from '@webpob/data';
import { acceptsSocketJewel, detectParentItemSubSockets, getSubSocketParentSlot, isSubSocketKey } from './itemSubSockets';
import { applyPoe2RunesToItem, getPoe2SocketLimits } from './poe2/poe2RuneEditor';
import { getPoe2ItemSockets } from './poe2/poe2ItemSockets';

beforeAll(() => {
  registerUniques(JSON.parse(readFileSync(new URL('../../public/data/poe2-uniques.json', import.meta.url), 'utf8')));
});

it.each([
  ["Eshtera's Path", 'Ring 1', 'Sapphire'], ["Safrin's Resolve", 'Ring 2', 'Ruby'], ["Zaida's Longevity", 'Ring 3', 'Emerald'],
] as const)('enforces the jewel colour of %s', (name, slot, required) => {
  const parent = instantiateUniqueItem('poe2', getUniquesForGame('poe2').find(e => e.en === name)!);
  const key = slot + ' Jewel Socket 1';
  expect(isSubSocketKey(key)).toBe(true);
  expect(getSubSocketParentSlot(key)).toBe(slot);
  expect(detectParentItemSubSockets(slot, parent, createEmptyBuild('poe2')).map(s => s.slotKey)).toEqual([key]);
  for (const baseName of ['Ruby', 'Sapphire', 'Emerald', 'Diamond', 'Ruby Ring']) {
    expect(acceptsSocketJewel(parent, { baseName })).toBe(baseName === required);
  }
});

it("converts all augment sockets to a single jewel socket for Cadigan's Epiphany", () => {
  const rune = "Cadigan's Epiphany";
  const gloves = applyPoe2RunesToItem({ id: 'gloves', name: 'Gloves', baseName: 'Gloves', rarity: 'RARE', slotType: 'Gloves',
    quality: 0, sockets: 'S S', socketCount: 2, implicits: [], explicits: [] }, 'Gloves', [rune]);
  expect(gloves).toMatchObject({ sockets: 'J', jewelSocketCount: 1, socketCount: 0, runes: [rune] });
  expect(gloves.rawText).toContain('Sockets: J\nRune: ' + rune);
  expect(getPoe2ItemSockets(gloves).jewelSocketCount).toBe(1);
  expect(getPoe2SocketLimits('Gloves', gloves).baseArtificerMax).toBe(0);
  expect(detectParentItemSubSockets('Gloves', gloves, createEmptyBuild('poe2'))[0]?.slotKey).toBe('Gloves Jewel Socket 1');
  expect(applyPoe2RunesToItem(gloves, 'Gloves', [rune, 'Iron Rune'])).toBe(gloves);
  expect(applyPoe2RunesToItem(gloves, 'Gloves', [])).toMatchObject({ sockets: 'S', socketCount: 1 });
});

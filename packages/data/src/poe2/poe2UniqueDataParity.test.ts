import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEmptyBuild } from '../samples.js';
import { findGemByName, getGemById } from '../gems.js';
import { registerGemsData, type CompactGemsPayload } from '../treeLoader.js';
import { instantiateUniqueItem, type CompactUniqueEntry, type CompactUniquesPayload } from '../uniques.js';

const dataRoot = new URL('../../../../apps/web/public/data/', import.meta.url);
const readJson = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, dataRoot), 'utf8'));
const payload = readJson<CompactUniquesPayload>('poe2-uniques.json');
const gems = readJson<CompactGemsPayload>('poe2-gems.json');
const bases = readJson<{ bases: Record<string, { zh?: string; i?: string }> }>('poe2-bases.json');
const tw = readJson<{ bases: Record<string, string>; uniques: Record<string, string> }>('poe2-i18n-zh-TW.json');
const unique = (name: string): CompactUniqueEntry => {
  const entry = payload.uniques.find(item => item.en === name);
  expect(entry, name).toBeDefined();
  return entry!;
};

beforeAll(() => registerGemsData('poe2', gems));

describe('PoE 2 1.0 unique data parity', () => {
  it('keeps the declared unique count consistent', () => {
    expect(payload.count).toBe(payload.uniques.length);
  });

  it('aligns raw rolls with the resolved modifier in each version and variant', () => {
    const range = /\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/g;
    const shape = (line: string) => line.replace(range, '#').replace(/\d+(?:\.\d+)?/g, '#')
      .toLowerCase().replace(/charm slots$/, 'charm slot');
    for (const entry of payload.uniques) {
      for (const option of [entry, ...(entry.variants ?? []), ...(entry.legacyVersions ?? [])]) {
        for (const [raw, resolved] of [[option.ir, option.i], [option.er, option.e]] as const) {
          if (!raw) continue;
          expect(raw.join(' '), entry.en).toMatch(range);
          expect(raw.map(shape), entry.en).toEqual(resolved?.map(shape));
          const tags = (line: string) => option.modTags?.[line];
          expect(raw.map(tags), entry.en).toEqual(resolved?.map(tags));
        }
      }
    }
    for (const name of ['Astramentis', 'Ingenuity', 'The Adorned', 'Morior Invictus']) {
      expect(unique(name).er?.join(' '), name).toMatch(range);
    }
    const astramentis = unique('Astramentis');
    expect(astramentis.er![0]).toBe('+(50-100) to all Attributes');
    expect(astramentis.modTags![astramentis.er![0]!]).toBe('attribute');
    const amulet = instantiateUniqueItem('poe2', astramentis);
    expect(amulet.modLines?.[1]).toMatchObject({
      modTags: ['attribute'], rawTaggedLine: '{tags:attribute}+75 to all Attributes',
    });
    expect(amulet.rawText).toContain('{tags:attribute}+6 to all Attributes');
  });

  it.each(["Atziri's Splendour", "Serpent's Egg", 'The Fallen Formation', 'Guiding Palm', 'Byrnabas',
    'The Watcher in the Dark', 'Cursecarver', 'The Vertex'])('exports localized choices for %s', name => {
    const entry = unique(name);
    expect(entry.variants).toHaveLength(entry.variantNames!.length);
    entry.variants!.forEach((option, idx) => {
      expect(option).toMatchObject({ id: 'variant-' + (idx + 1), variant: idx + 1, en: entry.variantNames![idx] });
      expect(option.zh).toMatch(/[\u3400-\u9fff]/);
      expect(option.zhTw).toMatch(/[\u3400-\u9fff]/);
      const item = instantiateUniqueItem('poe2', entry, 0, option.id);
      expect(item.explicits).toEqual(option.e);
      if (name === "Atziri's Splendour") {
        expect(item.explicits.filter(l => l.includes('Socketed Soul Cores'))).toHaveLength(1);
        expect(item.explicits.filter(l => l.includes('% increased'))).toHaveLength(1);
      }
    });
  });

  it.each([
    ['Amor Mandragora', 'Changeling Talisman'],
    ['The Flesh Poppet', 'Vicious Talisman'],
    ['Fury of the King', 'Ashbark Talisman'],
    ["Hysseg's Claw", 'Familial Talisman'],
    ['Spiteful Floret', 'Nettle Talisman'],
    ['Surge of the Tide', 'Lumbering Talisman'],
  ])('exports %s with its official talisman base and localizations', (name, base) => {
    const item = unique(name);
    expect(item.s).toBe('Weapon 1');
    expect(item.b).toBe(base);
    expect(item.bz).toBe(bases.bases[base]!.zh);
    expect(item.bzTw).toBe(tw.bases[base]);
    expect(item.bz).toMatch(/[\u3400-\u9fff]/);
    expect(item.bzTw).toMatch(/[\u3400-\u9fff]/);
    expect(item.zh).toMatch(/[\u3400-\u9fff]/);
    expect(item.zhTw).toBe(tw.uniques[name]);
    expect(item.zhTw).toMatch(/[\u3400-\u9fff]/);
    expect(item.e.length).toBeGreaterThan(0);
    expect(item.e.join('\n')).not.toMatch(/[{}]|\(\d+-\d+\)/);
  });

  it('preserves exact talisman midpoint modifiers and joins wrapped sentences', () => {
    expect(unique('Amor Mandragora').e).toEqual([
      'Adds 18 to 25 Physical Damage', '+11 to Intelligence', '12% increased Skill Effect Duration',
      'Enemies in your Presence are Hindered', 'Gain 1 Druidic Prowess for every 20 total Rage spent',
    ]);
    expect(unique('The Flesh Poppet').e).toEqual([
      '105% increased Physical Damage', '10% increased Attack Speed', '+10 to all Attributes',
      '35% reduced Presence Area of Effect',
      'Copy a random Modifier from each enemy in your Presence when you Shapeshift to an Animal form',
      'Modifiers gained this way are lost after 30 seconds or when you next Shapeshift',
    ]);
    expect(unique('Fury of the King').i).toEqual([
      'Grants Skill: Level 10 Molten Crash', '65% increased Flammability Magnitude',
    ]);
    expect(unique('Fury of the King').e).toEqual([
      'Adds 546 to 680 Fire Damage', 'Bear Skills Convert 80% of Physical Damage to Fire Damage',
      '17% reduced Attack Speed', '+35 to Strength',
      'Skills which require Glory generate 3 Glory every 2 seconds', 'Enemies in your Presence have Exposure',
    ]);
    expect(unique("Hysseg's Claw").i).toEqual([
      'Grants Skill: Level 10 Cackling Companions', 'Minions deal 40% increased Damage',
    ]);
    expect(unique("Hysseg's Claw").e).toEqual([
      '85% increased Physical Damage', '5% increased Movement Speed', '+11 to Strength',
      '+11 to Intelligence', '6% increased Damage per Minion',
    ]);
    expect(unique('Spiteful Floret').i).toEqual(['Grants Skill: Level 10 Sanguine Revelry']);
    expect(unique('Spiteful Floret').e).toEqual([
      '75% increased Physical Damage', '8% increased Attack Speed', '+10 to Strength',
      '50% chance to inflict Bleeding on Hit', 'Every 5 Rage also grants 5% of Damage taken Recouped as Life',
    ]);
    expect(unique('Surge of the Tide').e).toEqual([
      '275% increased Physical Damage', '40% increased Armour', '12% reduced Attack Speed', '+25 to Strength',
      'Every second Slam Skill you use while Shapeshifted is Ancestrally Boosted',
      'Every second Strike Skill you use while Shapeshifted is Ancestrally Boosted',
    ]);
  });

  it('preserves source league, grouped selections and legacy bases independently', () => {
    expect(unique('Bonemeld').league).toBe('Conquerors of Wraeclast');
    expect(unique('The Unborn Lich').variantGroups).toEqual({ 1: 2, 2: 9, 3: 13, 4: 14 });
    expect(unique('Byrnabas').variantGroups).toEqual({ 1: 1 });
    expect(unique('The Watcher in the Dark').variant).toBe(1);
    expect(instantiateUniqueItem('poe2', unique("Pale Sovereign's Demand"))).toMatchObject({
      variant: 13, variantAlts: [51, 98], league: 'Conquerors of Wraeclast',
      explicits: ['Grants Lesser Agility Affinity', 'Grants Moderate Marksman Affinity'],
    });
    const belt = payload.uniques.find(u => u.en === 'Midnight Braid' && u.b === 'Linen Belt')!;
    const legacy = instantiateUniqueItem('poe2', belt, 0, 'Pre 1.0.0');
    expect(legacy.baseName).toBe('Rawhide Belt');
    expect(legacy.implicits[0]).toContain('Life Recovery');
    expect(belt.i!.join(' ')).toContain('Mana Recovery');
  });

  it('keeps only Current Olroth and Wulfsbane version lines', () => {
    expect(unique("Olroth's Resolve").e).toEqual([
      '125% increased Charges per use',
      'Lose 50% of current Runic Ward when Effect ends to gain 200% of that amount as Guard for 10 seconds',
    ]);
    expect(unique("Olroth's Resolve").e.join('\n')).not.toMatch(/Instant Recovery|Excess Life Recovery/);
    expect(unique('Wulfsbane').e).toContain('Intimidate Enemies on Block for 8 seconds');
    expect(unique('Wulfsbane').e.join('\n')).not.toContain('Permanently Intimidate');
    expect(unique('Idol of Uldurn').e).toContain('12% increased Spirit');
    expect(unique('Controlled Metamorphosis').e.join('\n')).not.toContain('Chaos Resistance');
  });

  it.each(['Spiralling Conspiracy', 'Spiraling Conspiracy', 'SPIRALLING CONSPIRACY', 'sPiRaLiNg CoNsPiRaCy'])(
    'resolves the granted skill spelling %s without changing saved gem IDs', async name => {
      // Keep this integration assertion outside the data package's compilation graph.
      const calcModulePath = fileURLToPath(new URL('../../../calc/src/grantedSkills.ts', import.meta.url));
      const { discoverGrantedSkills } = await import(calcModulePath);
      const id = 'poe2_spiralingconspiracy';
      expect(getGemById('poe2', name)?.id).toBe(id);
      expect(findGemByName('poe2', name)?.id).toBe(id);
      const build = createEmptyBuild('poe2');
      const item = instantiateUniqueItem('poe2', { ...unique("The Raven's Flock"), i: [`Grants Skill: Level 10 ${name}`] });
      build.items[item.id] = item;
      build.equipped['Weapon 1'] = item.id;
      expect(discoverGrantedSkills(build).map((grant: { gem?: { id: string }; level: number }) =>
        [grant.gem?.id, grant.level])).toContainEqual([id, 10]);
    },
  );

  it('uses the current Raven display name and keeps both spelling aliases', () => {
    expect(unique("The Raven's Flock").i).toEqual(['Grants Skill: Level 10 Spiralling Conspiracy']);
    expect(bases.bases['Perching Staff']?.i).not.toContain('Spiraling Conspiracy');
    const gem = gems.gems.find(gem => gem.id === 'poe2_spiralingconspiracy')!;
    expect(gem.en).toBe('Spiralling Conspiracy');
    expect(gem.altIds).toEqual(expect.arrayContaining(['Spiraling Conspiracy', 'Spiralling Conspiracy']));
  });

  it('updates The Adorned midpoint and current labels while retaining its historical variant', () => {
    const item = unique('The Adorned');
    expect(item.e).toEqual(['70% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels']);
    const current = item.variants!.find(variant => variant.en === 'Uncultivated')!;
    expect(current.er?.[0]).toContain('(13-127)%');
    expect(current).toMatchObject({ zh: '未培育', zhTw: '未栽培' });
    expect(current.e).toEqual(item.e);
    const cultivated = item.variants!.find(variant => variant.en === 'Cultivated (Rare Jewel Effect)')!;
    expect(cultivated.er).toEqual(['(3-29)% increased Effect of Jewel Socket Passive Skills containing Corrupted Rare Jewels']);
    expect(cultivated).toMatchObject({ zh: '已培育（稀有珠宝效果）', zhTw: '已栽培（稀有珠寶效果）', variant: 2 });
    const jewel = instantiateUniqueItem('poe2', item, 0, cultivated.id);
    expect(jewel.explicits).toEqual(['16% increased Effect of Jewel Socket Passive Skills containing Corrupted Rare Jewels']);
    expect(jewel.corrupted).toBe(true);
    expect(jewel.modLines?.[0]?.mutated).toBe(true);
    expect(item.variants!.find(variant => variant.en.includes('Pre 0.4.0'))?.er?.[0]).toContain('(0-100)%');
  });

  it.each(['Sunsplinter', 'Morior Invictus', 'Darkness Enthroned', 'Mageblood'])(
    '%s variants instantiate complete items with localized labels', name => {
      const item = unique(name);
      expect(item.variants!.length).toBeGreaterThan(1);
      expect(new Set(item.variants!.map(variant => variant.id)).size).toBe(item.variants!.length);
      expect(item.variants![0]!.e).toEqual(item.e);
      for (const variant of item.variants!) {
        expect(variant.en.trim()).not.toBe('');
        expect(variant.zh).toMatch(/[\u3400-\u9fff]/);
        expect(variant.zhTw).toMatch(/[\u3400-\u9fff]/);
        expect(variant.e.length).toBeGreaterThan(0);
        for (const line of variant.e) expect(line).not.toMatch(/[{}]|^Variant:|^Allow Duplicate/);
        expect(instantiateUniqueItem('poe2', item, 0, variant.id).explicits).toEqual(variant.e);
      }
    },
  );

  it('keeps all Sunsplinter resistance and skill selectors complete', () => {
    const item = unique('Sunsplinter');
    expect(item.variants).toHaveLength(11);
    expect(item.e).toEqual([
      '200% increased Evasion Rating', '+1% to Maximum Fire Resistance', '+2% to Maximum Cold Resistance',
      '+3% to Maximum Lightning Resistance', '+1 to Level of all Fire Skills',
      '+1 to Level of all Cold Skills', '+2 to Level of all Lightning Skills',
    ]);
    const resistanceOptions = new Set<string>();
    for (const variant of item.variants!) {
      expect(variant.e).toHaveLength(7);
      expect(variant.e[0]).toBe(item.e[0]);
      expect(variant.e.filter(line => line.includes('Maximum'))).toHaveLength(3);
      expect(variant.e.filter(line => line.includes('Level'))).toHaveLength(3);
      resistanceOptions.add(variant.e.slice(1, 4).join(';'));
    }
    expect(resistanceOptions.size).toBe(6);
  });

  it('keeps Morior current three-affix presets and four sockets', () => {
    const item = unique('Morior Invictus');
    expect(item.sk).toBe('S S S S');
    expect(item.e).toEqual([
      '350% increased Armour, Evasion and Energy Shield', '+12 to Spirit per Socket filled',
      '+52 to maximum Life per Socket filled', '+55 to maximum Mana per Socket filled',
    ]);
    expect(item.variants).toHaveLength(8);
    for (const variant of item.variants!) {
      expect(variant.e).toHaveLength(4);
      expect(variant.e[0]).toBe(item.e[0]);
      expect(variant.e.slice(1).every(line => line.includes('per Socket filled'))).toBe(true);
    }
    for (const affix of ['Elemental Resistances', 'Chaos Resistance', 'Attributes', 'Global Armour', 'Stun Threshold', 'Life Regeneration', 'Critical Damage Bonus']) {
      expect(item.variants!.some(variant => variant.e.some(line => line.includes(affix))), affix).toBe(true);
    }
  });

  it('keeps all five Darkness Enthroned slots and its full implicits', () => {
    const item = unique('Darkness Enthroned');
    expect(item.sk).toBe('S S');
    expect(item.i).toEqual(['Has 2 Charm Slots', 'Flasks gain 0.29 charges per Second']);
    expect(item.variants!.map(variant => variant.en).sort()).toEqual(['Body Armour', 'Boots', 'Gloves', 'Helmet', 'Shield']);
    for (const variant of item.variants!) {
      expect(variant.i).toEqual(item.i);
      expect(variant.e).toEqual(['75% increased effect of Socketed Augment Items',
        `This item gains bonuses from Socketed Items as though it was a ${variant.en}`]);
    }
  });

  it('keeps four Mageblood legacy slots per preset and covers all fourteen legacy types', () => {
    const item = unique('Mageblood');
    expect(item.e.slice(0, 4)).toEqual(['Legacy of Amethyst', 'Legacy of Basalt', 'Legacy of Bismuth', 'Legacy of Diamond']);
    const all = new Set<string>();
    for (const variant of item.variants!) {
      expect(variant.e).toHaveLength(5);
      const legacies = variant.e.filter(line => line.startsWith('Legacy of '));
      expect(legacies).toHaveLength(4);
      for (const legacy of legacies) all.add(legacy);
      expect(variant.e[4]).toBe("All Mage's Legacies have 37% increased effect per duplicate Mage's Legacy you have");
    }
    expect([...all].sort()).toEqual(['Amethyst', 'Basalt', 'Bismuth', 'Diamond', 'Gold', 'Granite', 'Jade',
      'Quicksilver', 'Ruby', 'Sapphire', 'Silver', 'Stibnite', 'Sulphur', 'Topaz'].map(name => 'Legacy of ' + name).sort());
  });
});

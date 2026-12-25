import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { getBaseItemStats, registerBaseItems, type CompactBaseItemsPayload } from '../baseItems.js';

const payload = JSON.parse(readFileSync(
  new URL('../../../../apps/web/public/data/poe2-bases.json', import.meta.url), 'utf8',
)) as CompactBaseItemsPayload;

beforeAll(() => registerBaseItems(payload));

// Full implicit text from the upstream PoB2 base definitions, including secondary modifiers.
const trapImplicits: Record<string, string> = {
  "Basket Trap": "Grants Skill: Shrapnel Trap",
  "Clay Trap": "Grants Skill: Shrapnel Trap",
  "Clamping Trap": "Grants Skill: Shrapnel Trap\\nPhysical Damage is Pinning",
  "Urn Trap": "Grants Skill: Shrapnel Trap\\nGrants Skill: Level (1-20) Release Toxins",
  "Brazier Trap": "Grants Skill: Shrapnel Trap\\nIgnites you inflict spread to other Enemies that\\nstay within 1.5 metres for 0.5 seconds",
  "Bladed Trap": "Grants Skill: Shrapnel Trap",
  "Spike Trap": "Grants Skill: Shrapnel Trap\\nImpaling Hits with this Weapon Impale +1 time",
  "Conduit Trap": "Grants Skill: Shrapnel Trap\\nGrants Skill: Level (1-20) Conduit",
  "Snare Trap": "Grants Skill: Shrapnel Trap\\nSnares targets Hit",
  "Lead Trap": "Grants Skill: Shrapnel Trap\\nTrap Rearm time is 4 seconds\\nTraps have 100% Surpassing Chance to Rearm",
  "Medallion Trap": "Grants Skill: Shrapnel Trap",
  "Clockwork Trap": "Grants Skill: Shrapnel Trap\\nSkills which Throw Traps have +1 Cooldown use",
  "Refined Trap": "Grants Skill: Shrapnel Trap\\n+1 to Trap Limit",
  "Jaw Trap": "Grants Skill: Shrapnel Trap\\nPhysical Damage is Pinning",
  "Amphora Trap": "Grants Skill: Shrapnel Trap\\nGrants Skill: Level (1-20) Release Toxins",
  "Arsonist's Trap": "Grants Skill: Shrapnel Trap\\nIgnites you inflict spread to other Enemies that\\nstay within 1.5 metres for 0.5 seconds",
  "Lethal Trap": "Grants Skill: Shrapnel Trap",
  "Voltaic Trap": "Grants Skill: Shrapnel Trap\\nGrants Skill: Level (1-20) Conduit",
  "Hook Trap": "Grants Skill: Shrapnel Trap\\nSnares targets Hit",
  "Heavy Trap": "Grants Skill: Shrapnel Trap\\nTrap Rearm time is 4 seconds\\nTraps have 100% Surpassing Chance to Rearm",
  "Mechanised Trap": "Grants Skill: Shrapnel Trap\\nSkills which Throw Traps have +1 Cooldown use",
  "Masterwork Trap": "Grants Skill: Shrapnel Trap\\n+1 to Trap Limit"
};
const swordImplicits: Record<string, string> = {
  "Shortsword": "Grants Skill: Parry",
  "Broadsword": "Grants Skill: Parry",
  "Sanctuary Sword": "Grants Skill: Parry\\nParried Debuff lasts for an additional +1 second",
  "Scimitar": "Grants Skill: Parry",
  "Charred Shortsword": "Grants Skill: Parry\\nIgnites you inflict deal Damage (15-25)% faster",
  "Sickle Sword": "Grants Skill: Parry\\n25% increased Melee Strike Range with this weapon",
  "Slaughter Blade": "Grants Skill: Parry",
  "Treasured Blade": "Grants Skill: Parry\\n(15-20)% increased Rarity of Items found",
  "Cutlass": "Grants Skill: Parry\\nReady Stance has 25% less Movement Speed Penalty",
  "Runic Shortsword": "Grants Skill: Parry\\n+1 to maximum Sockets",
  "Kopis": "Grants Skill: Parry",
  "Commander Sword": "Grants Skill: Parry\\nRallies for (10-12)% of Weapon Damage",
  "Falchion": "Grants Skill: Parry",
  "Gothic Sword": "Grants Skill: Parry\\nYour Strikes are Vampirically Boosted once every 6 seconds",
  "Dark Blade": "Grants Skill: Parry\\nGrants (2-3) Rage on Hit\\nGains 1 to 2 Added Chaos damage per Rage",
  "Mortuary Sword": "Grants Skill: Parry\\nParried Debuff lasts for an additional +1 second",
  "Sabre": "Grants Skill: Parry",
  "Molten Shortsword": "Grants Skill: Parry\\nIgnites you inflict deal Damage (15-25)% faster",
  "Messer": "Grants Skill: Parry\\nReady Stance has 25% less Movement Speed Penalty",
  "Machete": "Grants Skill: Parry",
  "Kalguuran Shortsword": "Grants Skill: Parry\\n+1 to maximum Sockets",
  "Imperial Sword": "Grants Skill: Parry\\nRallies for (10-12)% of Weapon Damage",
  "Vampiric Sword": "Grants Skill: Parry\\nYour Strikes are Vampirically Boosted once every 6 seconds",
  "Flourished Longsword": "Grants Skill: Parry",
  "Balanced Longsword": "Grants Skill: Parry"
};
const targeImplicits: Record<string, string> = {
  "Hardwood Targe": "Grants Skill: Parry",
  "Pelage Targe": "Grants Skill: Parry",
  "Studded Targe": "Grants Skill: Parry",
  "Crescent Targe": "Grants Skill: Parry",
  "Chiseled Targe": "Grants Skill: Parry",
  "Feathered Targe": "Grants Skill: Parry",
  "Stratified Targe": "Grants Skill: Parry",
  "Carved Targe": "Grants Skill: Parry",
  "Mosaic Targe": "Grants Skill: Parry",
  "Aureate Targe": "Grants Skill: Parry",
  "Grand Targe": "Grants Skill: Parry",
  "Ironwood Targe": "Grants Skill: Parry",
  "Fur-lined Targe": "Grants Skill: Parry",
  "Mercenary Targe": "Grants Skill: Parry",
  "Polished Targe": "Grants Skill: Parry",
  "Stone Targe": "Grants Skill: Parry",
  "Avian Targe": "Grants Skill: Parry",
  "Mammoth Targe": "Grants Skill: Parry",
  "Baroque Targe": "Grants Skill: Parry",
  "Soaring Targe": "Grants Skill: Parry",
  "Golden Targe": "Grants Skill: Parry",
  "Runeforged Hardwood Targe": "Grants Skill: Parry",
  "Runeforged Pelage Targe": "Grants Skill: Parry",
  "Runeforged Studded Targe": "Grants Skill: Parry",
  "Runeforged Crescent Targe": "Grants Skill: Parry",
  "Runeforged Chiseled Targe": "Grants Skill: Parry",
  "Runeforged Feathered Targe": "Grants Skill: Parry",
  "Runeforged Stratified Targe": "Grants Skill: Parry",
  "Runeforged Carved Targe": "Grants Skill: Parry",
  "Runeforged Mosaic Targe": "Grants Skill: Parry",
  "Runeforged Aureate Targe": "Grants Skill: Parry",
  "Runeforged Grand Targe": "Grants Skill: Parry",
  "Runeforged Polished Targe": "Grants Skill: Parry",
  "Runeforged Stone Targe": "Grants Skill: Parry",
  "Runeforged Avian Targe": "Grants Skill: Parry",
  "Runeforged Mammoth Targe": "Grants Skill: Parry",
  "Runeforged Baroque Targe": "Grants Skill: Parry",
  "Runeforged Soaring Targe": "Grants Skill: Parry\\nMaintain Ready Stance when you Parry",
  "Runeforged Golden Targe": "Grants Skill: Parry",
  "Runemastered Hardwood Targe": "Grants Skill: Parry",
  "Runemastered Crescent Targe": "Grants Skill: Parry",
  "Venerable Defender": "Grants Skill: Parry",
  "Runemastered Venerable Defender": "Grants Skill: Parry"
};

describe('PoE 2 innate base skill contract', () => {
  it('retains every base and the Prospero coin entry', () => {
    expect(Object.keys(payload.bases)).toHaveLength(payload.count);
    expect(payload.bases["Prospero's Coin"]).toBeDefined();
  });

  it('covers all 22 trap tools without dropping any secondary implicit', () => {
    expect(Object.keys(trapImplicits)).toHaveLength(22);
    expect(Object.keys(payload.bases).filter(name => payload.bases[name]!.t === 'Trap').sort())
      .toEqual(Object.keys(trapImplicits).sort());
    for (const [name, implicit] of Object.entries(trapImplicits)) {
      expect(payload.bases[name]!.i, name).toBe(implicit);
      expect(getBaseItemStats(name, 0, 'poe2')?.implicit, name).toBe(implicit);
      expect(getBaseItemStats(name, 0, 'poe2')?.socketLimit, name).toBe(4);
      expect(implicit.split(/\\n|\n/), name).toContain('Grants Skill: Shrapnel Trap');
    }
  });

  it.each([
    ['Urn Trap', 'Release Toxins'], ['Amphora Trap', 'Release Toxins'],
    ['Conduit Trap', 'Conduit'], ['Voltaic Trap', 'Conduit'],
  ])('%s keeps the secondary %s skill', (name, skill) => {
    expect(payload.bases[name!]!.i!.split(/\\n|\n/)).toContain(`Grants Skill: Level (1-20) ${skill}`);
  });

  it('grants Parry from the dagger and all 25 affected swords with their secondary implicits', () => {
    expect(payload.bases['Parrying Dagger']!.i).toBe('Grants Skill: Parry');
    expect(Object.keys(swordImplicits)).toHaveLength(25);
    for (const [name, implicit] of Object.entries(swordImplicits)) {
      expect(payload.bases[name]!.i, name).toBe(implicit);
      expect(implicit.split(/\\n|\n/), name).toContain('Grants Skill: Parry');
    }
  });

  it('grants Parry from all 42 unambiguous targes and the stored Runemastered Defender variant', () => {
    expect(Object.keys(targeImplicits)).toHaveLength(43);
    expect(Object.keys(payload.bases).filter(name => payload.bases[name]!.g?.includes('str_dex_shield')).sort())
      .toEqual(Object.keys(targeImplicits).sort());
    for (const [name, implicit] of Object.entries(targeImplicits)) {
      expect(payload.bases[name]!.i, name).toBe(implicit);
      expect(implicit.split(/\\n|\n/), name).toContain('Grants Skill: Parry');
    }
    expect(payload.bases['Runemastered Venerable Defender']!.a).toEqual([112, 102, 0, 25, 53]);
  });

  it('keeps tower/crest Raise Shield, buckler Parry, and the stored Crucible variant', () => {
    for (const name of ['Splintered Tower Shield', 'Emblem Crest Shield']) {
      expect(payload.bases[name]!.i).toContain('Grants Skill: Raise Shield');
    }
    for (const base of Object.values(payload.bases).filter(base => base.g?.includes('dex_shield'))) {
      expect(base.i).toContain('Grants Skill: Parry');
    }
    const crucible = payload.bases['Runemastered Crucible Tower Shield']!;
    expect(crucible.a).toEqual([162, 0, 0, 26, 35]);
    expect(crucible.i!.split(/\\n|\n/)).toEqual([
      '(15-25)% of Damage is taken from Mana before Life', 'Grants Skill: Raise Shield',
    ]);
  });
});

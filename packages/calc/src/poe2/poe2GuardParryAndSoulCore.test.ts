import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type Item } from '@webpob/core';
import {
  createEmptyBuild, getGemById, instantiateUniqueItem, registerGemsData, registerPoe2RunesData,
  type CompactGemsPayload, type CompactUniquesPayload,
} from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { parseModLines } from '../modParser.js';
import { runCalcSetup } from '../calcSetup.js';
import { ModDB } from '../modDb.js';

function readData<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(`../../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8')) as T;
}
const runes = readData<{ runes: Record<string, Record<string, { type: string; lines: string[] }>> }>('runes');
const uniques = readData<CompactUniquesPayload>('uniques');
beforeAll(() => {
  registerGemsData('poe2', readData<CompactGemsPayload>('gems'));
  registerPoe2RunesData(runes);
});

function build(gemId = 'poe2_playerdefault1hmace'): Build {
  const b = createEmptyBuild('poe2');
  b.tree.allocatedNodeIds = [];
  b.items = {};
  b.equipped = {};
  b.skills = [{ id: 'main', label: '', enabled: true, gems: [
    { instanceId: 'main', gemId, enabled: true, level: 20, quality: 0 },
  ] }];
  b.mainSkillGroupId = 'main';
  b.config = { ...b.config, enemyIsBoss: 'None', enemyArmour: 0, enemyEvasion: 0, enemyShocked: false,
    customMods: "Your Hits can't be Evaded", rawInputs: {
      enemyDamageType: 'Spell', enemyPhysicalDamage: 100, enemyFireDamage: 0,
      enemyColdDamage: 0, enemyLightningDamage: 0, enemyChaosDamage: 0, enemyCritChance: 0,
    } };
  return b;
}

function equip(b: Build, item: Item) {
  b.items[item.id] = item;
  if (item.slotType !== 'Any') b.equipped[item.slotType] = item.id;
}
function mace(id: string, slot: 'Weapon 1' | 'Weapon 2', damage = 100, aps = 1.2): Item {
  return { id, name: 'Synthetic Mace', baseName: 'Synthetic Mace', slotType: slot, rarity: 'NORMAL',
    quality: 0, implicits: [], explicits: [], weaponStats: { weaponType: 'Mace', twoHanded: false,
      physicalMin: damage, physicalMax: damage, attacksPerSecond: aps, critChance: 0 } };
}
function attackBuild(gemId?: string): Build {
  const b = build(gemId);
  equip(b, mace('main', 'Weapon 1'));
  return b;
}
function charm(b: Build, active: boolean | undefined) {
  equip(b, { id: 'charm', name: 'Stone Charm', baseName: 'Stone Charm', slotType: 'Charm 1',
    rarity: 'MAGIC', quality: 0, implicits: [], explicits: ['Also grants 174 Guard'] });
  b.activeFlaskSlots = active === undefined ? undefined : { 'Charm 1': active };
}

describe('sync43 flat Charm Guard (#2739)', () => {
  it.each(['Also grants 174 Guard', 'also grants 174 guard', 'ALSO GRANTS 174 GUARD'])('parses %s as absorption plus a MAX source', line => {
    expect(parseModLines([line], 'Stone Charm', { game: 'poe2' })).toEqual([
      expect.objectContaining({ name: 'GuardAbsorbRate', type: 'BASE', value: 100 }),
      expect.objectContaining({ name: 'GuardAbsorbLimit', type: 'MAX', value: 174 }),
    ]);
    expect(parseModLines([line], 'Stone Charm', { game: 'poe1' })).toEqual([]);
  });

  it('only applies active equipped Charms and raises max hit / EHP by the capped Guard', () => {
    const b = build();
    const baseline = calculateBuild(b).defence;
    expect(baseline.life).toBe(65);
    expect(baseline.energyShield).toBe(0);
    charm(b, true);
    const active = calculateBuild(b);
    expect(active.defence.guard).toBe(130);
    expect(active.defence.maxPhysHitTaken).toBe(baseline.maxPhysHitTaken! + 130);
    expect(active.defence.effectiveHitPool).toBe(baseline.effectiveHitPool + 130);
    expect(active.breakdowns.find(row => row.label === 'Guard')?.sources)
      .toContainEqual(expect.objectContaining({ source: expect.stringContaining('Stone Charm') }));
    for (const state of [false, undefined]) {
      charm(b, state);
      expect(calculateBuild(b).defence.guard ?? 0).toBe(0);
    }
  });

  it.each([[0, 174], [100, 174], [200, 200]])('takes MAX of Charm 174 and manual %s at 500 Life', (manual, guard) => {
    const b = build();
    b.config.importedPartyMods = [{ name: 'Life', type: 'OVERRIDE', value: 500,
      flags: 0, keywordFlags: 0, source: 'Synthetic Life pool' }];
    b.config.guardAmount = manual;
    charm(b, true);
    const result = calculateBuild(b).defence;
    expect(result.life).toBe(500);
    expect(result.guard).toBe(guard);
    expect(result.maxPhysHitTaken).toBe(500 + guard);
    expect(result.effectiveHitPool).toBe(500 + guard);
  });
});

describe('sync43 one Parry Debuff (#2816)', () => {
  it.each(['parryActive', 'enemyParried', 'conditionParryActive', 'conditionEnemyParried'])('routes %s to attacks only, with exact default and scaled magnitudes', key => {
    for (const gem of ['poe2_playerdefault1hmace', 'poe2_bonecage']) {
      const b = attackBuild(gem);
      const baseline = calculateBuild(b).offence.averageHit;
      expect(baseline).toBeGreaterThan(0);
      for (const [active, magnitude, multiplier] of [[false, 0, 1], [true, 0, 1.5], [true, 50, 1.75]] as const) {
        b.config.rawInputs![key] = active;
        b.config.customMods = `Your Hits can't be Evaded\n${magnitude}% increased parried debuff magnitude`;
        const result = calculateBuild(b);
        expect(result.offence.averageHit / baseline).toBeCloseTo(gem === 'poe2_bonecage' ? 1 : multiplier, 4);
        if (gem !== 'poe2_bonecage' && active) {
          expect(result.breakdowns.find(row => row.label === 'Enemy Damage Taken')).toMatchObject({
            moreMultiplier: multiplier, sources: [expect.objectContaining({ source: 'Parry Debuff', type: 'MORE', value: magnitude ? 75 : 50 })],
          });
        }
      }
    }
  });

  it.each(['50% increased Parried Debuff Magnitude', '50% increased Parried Debuff Effect'])('supports canonical magnitude aliases for %s', line => {
    const b = attackBuild();
    const baseline = calculateBuild(b).offence.averageHit;
    b.config.rawInputs!.parryActive = true;
    b.config.customMods += `\n${line}`;
    expect(calculateBuild(b).offence.averageHit / baseline).toBeCloseTo(1.75, 4);
    const setup = runCalcSetup(b);
    expect(setup.auraEnemyDb.more('DamageTaken', ModFlag.Attack)).toBe(1.75);
    expect(setup.auraEnemyDb.more('DamageTaken', ModFlag.Spell)).toBe(1);
  });

  it('accepts ParryDebuffMagnitude INC and clamps negative magnitude to zero', () => {
    const b = attackBuild();
    const baseline = calculateBuild(b).offence.averageHit;
    b.config.rawInputs!.conditionParryActive = true;
    b.config.importedPartyMods = [{ name: 'ParryDebuffMagnitude', type: 'INC', value: 50,
      flags: 0, keywordFlags: 0, source: 'Synthetic magnitude' }];
    expect(calculateBuild(b).offence.averageHit / baseline).toBeCloseTo(1.75, 4);
    b.config.importedPartyMods[0]!.value = -200;
    expect(calculateBuild(b).offence.averageHit / baseline).toBeCloseTo(1, 4);
  });

  it.each(['parryActive', 'enemyParried'])('accepts the top-level %s config alias', key => {
    const b = attackBuild();
    const baseline = calculateBuild(b).offence.averageHit;
    Object.assign(b.config, { [key]: true });
    expect(calculateBuild(b).offence.averageHit / baseline).toBeCloseTo(1.5, 4);
  });

  it('activates from a semantic ParryActive condition modifier', () => {
    const b = attackBuild();
    const baseline = calculateBuild(b).offence.averageHit;
    b.config.importedPartyMods = [{ name: 'Condition:ParryActive', type: 'FLAG', value: true,
      flags: 0, keywordFlags: 0, source: 'Synthetic Parry condition' }];
    expect(calculateBuild(b).offence.averageHit / baseline).toBeCloseTo(1.5, 4);
  });

  it.each([false, true])('does not stack with repeated equipped Parry skills (Parry main: %s)', parryMain => {
    const b = attackBuild(parryMain ? 'poe2_parry' : undefined);
    if (parryMain) {
      b.items.main!.weaponStats!.weaponType = 'Sword';
      b.items.main!.weaponStats!.twoHanded = true;
      b.items.main!.baseName = 'Bastard Sword';
      b.skills[0]!.gems[0]!.skillIdAttr = 'ParrySwordTwoHandPlayer';
    }
    b.skills.push(...[1, 2].map(index => ({ id: `parry-${index}`, label: '', enabled: true, gems: [
      { instanceId: `parry-${index}`, gemId: 'poe2_parry', enabled: true, level: 20, quality: 0 },
    ] })));
    const baseline = calculateBuild(b).offence.averageHit;
    expect(baseline).toBeGreaterThan(0);
    b.config.rawInputs!.parryActive = true;
    b.config.customMods += '\n50% increased Parried Debuff Magnitude';
    const result = calculateBuild(b);
    expect(result.offence.averageHit / baseline).toBeCloseTo(1.75, 4);
    expect(result.breakdowns.find(row => row.label === 'Enemy Damage Taken')?.sources.filter(source => /parry/i.test(source.source)))
      .toHaveLength(1);
  });
});

const ticabaName = 'Soul Core of Ticaba';
const ticaba = runes.runes[ticabaName]!;
function atziri(extraType: string): Item {
  const entry = uniques.uniques.find(entry => entry.en === "Atziri's Splendour")!;
  expect(entry).toBeDefined();
  const item = instantiateUniqueItem('poe2', entry, 0);
  item.id = 'atziri';
  item.runes = [ticabaName];
  item.implicits.push(...ticaba['body armour']!.lines);
  item.explicits.push(`This item gains bonuses from Socketed Soul Cores as though it was also a ${extraType}`);
  return item;
}
function critReduction(item: Item): number {
  const result = resolveItemEffectiveStats(item, 'poe2');
  const db = new ModDB();
  db.addMods(parseModLines([...result.globalImplicits, ...result.globalExplicits], 'Soul Core', { game: 'poe2' }));
  return db.sum('INC', 'CritExtraDamageTaken');
}

describe('sync43 Shield Soul Core type and provenance (#2816)', () => {
  it('uses the shared Shield effect or its legacy Tower Shield fallback, with no Helmet bonus', () => {
    expect((ticaba.shield ?? ticaba['tower shield'])!.lines).toEqual(ticaba['body armour']!.lines);
    expect(ticaba.helmet).toBeUndefined();
    for (const type of ['targe', 'buckler', 'crest shield', 'tower shield']) {
      expect(ticaba[type]!.lines).toEqual(ticaba['body armour']!.lines);
    }
  });

  it('adds both identical native and Shield bonuses and updates the Helmet variant without mutation', () => {
    const item = atziri('Shield');
    const original = structuredClone(item);
    expect(critReduction(item)).toBe(-100);
    expect(critReduction(item)).toBe(-100);
    expect(item).toEqual(original);
    const b = build();
    equip(b, item);
    expect(runCalcSetup(b).db.sum('INC', 'CritExtraDamageTaken')).toBe(-100);
    expect(calculateBuild(b).defence.life).toBeGreaterThan(0);
    item.explicits[item.explicits.length - 1] = 'This item gains bonuses from Socketed Soul Cores as though it was also a Helmet';
    expect(critReduction(item)).toBe(-50);
    expect(runCalcSetup(b).db.sum('INC', 'CritExtraDamageTaken')).toBe(-50);
  });

  it('rebuilds combined exports and scales both contributions exactly once', () => {
    const item = atziri('Shield');
    item.implicits[item.implicits.length - 1] = ticaba['body armour']!.lines[0]!.replace('50%', '100%');
    expect(critReduction(item)).toBe(-100);
    item.explicits.push('100% increased effect of Socketed Soul Cores');
    expect(critReduction(item)).toBe(-200);
    item.implicits[item.implicits.length - 1] = ticaba['body armour']!.lines[0]!;
    expect(critReduction(item)).toBe(-200);
  });

  it('combines an unbaked native Soul Core with the additional Shield bonus in calculateBuild', () => {
    const item = atziri('Shield');
    item.implicits = [];
    const b = build();
    equip(b, item);
    expect(runCalcSetup(b).db.sum('INC', 'CritExtraDamageTaken')).toBe(-100);
    expect(calculateBuild(b).defence.life).toBeGreaterThan(0);
  });

  it.each([1, 2])('scales %s Jiquani\'s Thesis Helmet bonuses while preserving the fixed Armour divisor', count => {
    const item = atziri('Helmet');
    item.runes = Array.from({ length: count }, () => "Jiquani's Thesis");
    item.implicits = [];
    item.explicits.push('100% increased effect of Socketed Soul Cores');
    expect(runes.runes["Jiquani's Thesis"]!.helmet!.lines)
      .toEqual(['+1 to maximum Mana per 3 Item Armour on Equipped Helmet']);
    expect(resolveItemEffectiveStats(item, 'poe2').globalImplicits)
      .toEqual(Array.from({ length: count }, () => '+2 to maximum Mana per 3 Item Armour on Equipped Helmet'));
  });

  it.each(['Hardwood Targe', 'Desert Buckler', 'Crest Shield', 'Tower Shield'])('does not self-double %s with the additional Shield type', baseName => {
    const item: Item = { id: 'shield', name: 'Synthetic Shield', baseName, rarity: 'NORMAL', slotType: 'Weapon 2',
      quality: 0, runes: [ticabaName], implicits: [...ticaba.targe!.lines],
      explicits: ['This item gains bonuses from Socketed Soul Cores as though it was also a Shield'] };
    expect(critReduction(item)).toBe(-50);
    const b = attackBuild();
    equip(b, item);
    expect(runCalcSetup(b).db.sum('INC', 'CritExtraDamageTaken')).toBe(-50);
    expect(calculateBuild(b).offence.averageHit).toBeGreaterThan(0);
  });
});

describe('sync43 shipped alternating and simultaneous Mace attacks (#2816)', () => {
  it('Mace Strike alternates hands with harmonic speed and one hit per attack', () => {
    const b = attackBuild();
    equip(b, mace('off', 'Weapon 2', 200, 1.8));
    expect(getGemById('poe2', 'MeleeMaceMacePlayer')?.id).toBe('poe2_playerdefault1hmace');
    expect(getGemById('poe2', 'poe2_playerdefault1hmace')?.skillData?.doubleHitsWhenDualWielding).not.toBe(true);
    const result = calculateBuild(b).offence;
    // Dual-wield Mace Strike (MeleeMaceMacePlayer) has +30% base attackSpeedMultiplier
    // and alternates hands: harmonicMean(1.2, 1.8) * 1.3 = 1.44 * 1.3 = 1.872 -> 1.87.
    expect(result.speed).toBe(1.87);
    expect(result.totalDps / (result.averageHit * result.speed)).toBeCloseTo(1, 2);
    expect(result.hitDps / (result.averageHit * result.speed)).toBeCloseTo(1, 2);
  });

  it('Rolling Slam preserves simultaneous hits from both weapons and their DPS multiplier', () => {
    const b = attackBuild('poe2_rollingslam');
    equip(b, mace('off', 'Weapon 2', 200, 1.8));
    expect(getGemById('poe2', 'poe2_rollingslam')?.skillData?.doubleHitsWhenDualWielding).toBe(true);
    const result = calculateBuild(b).offence;
    expect(result.averageHit).toBeGreaterThan(0);
    // Rolling Slam displays average damage; hitDps retains actual simultaneous 2x hit cadence
    // (using exact unrounded speed, while result.speed is rounded to 2 decimal places).
    expect(result.hitDps / (result.averageHit * result.speed)).toBeCloseTo(2, 2);
    expect(result.showAverage).toBe(true);
  });
});

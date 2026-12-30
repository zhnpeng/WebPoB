// Real compact catalog + imported XML exercise the public engine entry point.
import fs from 'node:fs';
import path from 'node:path';
import { createEmptyBuild, findGemByName, getGemById, registerGemsData, registerBaseItems, getBaseItemStats } from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { calculateBuild } from '../engine.js';
import { enumerateGroupActiveSkills, resolvePoe2SupportGrantedEffects } from './poe2SupportGrantedSkills.js';

import { beforeAll, describe, expect, it } from 'vitest';
import { ModFlag, type Build, type SkillGroup, type GemDefinition } from '@webpob/core';
import { calcSocketedSkillEnergy, poe2EnergyRefundOutcomes, resolvePoe2EnergyTrigger } from './poe2MetaTriggers.js';
import { prunePoe2SupportContexts } from './poe2SupportGrantedSkills.js';
import { roundPoe2Cooldown } from './poe2MetaTriggers.js';
import { resolveActiveSkillPartAndStats } from '../multiPartAndMetaRuntime.js';

const gem = (id: string, name: string, extra: Partial<GemDefinition> = {}): GemDefinition => ({
  id, name: { en: name, zh: name }, category: 'active', game: 'poe2', color: 'blue', tags: ['Spell'],
  modFlags: ModFlag.Spell, keywordFlags: 0, stats: [], castTime: 0, ...extra,
});
const inst = (gemId: string) => ({ instanceId: gemId, gemId, level: 20, quality: 0, enabled: true });

describe('PoE2 energy trigger and support contexts', () => {
  it('uses Comet 2.4 seconds and Spark 0.7 seconds for 240/70 Energy', () => {
    expect(calcSocketedSkillEnergy(gem('comet', 'Comet', { castTime: 2.4 }))).toBe(240);
    expect(calcSocketedSkillEnergy(gem('spark', 'Spark', { castTime: 0.7 }))).toBe(70);
  });

  it('computes Cast on Dodge max Energy 310 and upstream trigger rate', () => {
    const meta = gem('dodge', 'Cast on Dodge', { skillData: { energyPerMetreDodgeRolling: 2, maxEnergyFromSocketedSkills: 1 }, compiledMods: [{ name: 'EnergyGenerated', type: 'INC', value: 57, flags: 0, keywordFlags: 0 }] });
    const out = resolvePoe2EnergyTrigger({ meta: { def: meta, inst: inst(meta.id) }, payloads: [
      { def: gem('comet', 'Comet', { castTime: 2.4 }), inst: inst('comet') },
      { def: gem('spark', 'Spark', { castTime: 0.7 }), inst: inst('spark') },
    ] });
    expect(out.maxEnergy).toBe(310);
    expect(out.triggerRate).toBeCloseTo(0.0404, 3);
  });

  it('keeps per-skill refund outcomes independent', () => {
    const outcomes = poe2EnergyRefundOutcomes([240, 70], 0.35);
    expect([...outcomes.values()].reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(outcomes.has(120)).toBe(true);
  });

  it('prunes support contexts while retaining both contexts when both are supported', () => {
    const spell = gem('spell', 'Mana Flare (Spell)', { supportContext: 'spell' });
    const attack = gem('attack', 'Mana Flare (Attack)', { supportContext: 'attack', modFlags: ModFlag.Attack });
    expect(prunePoe2SupportContexts([{ def: spell }, { def: attack }], { attack: false, spell: true })).toHaveLength(1);
    expect(prunePoe2SupportContexts([{ def: spell }, { def: attack }], { attack: true, spell: true })).toHaveLength(2);
    expect(prunePoe2SupportContexts([{ def: spell }, { def: attack }], { attack: false, spell: false })).toHaveLength(1);
  });
});


let catalog: GemDefinition[];
beforeAll(() => {
  const data = path.resolve(__dirname, '../../../../apps/web/public/data');
  catalog = registerGemsData('poe2', JSON.parse(fs.readFileSync(path.join(data, 'poe2-gems.json'), 'utf8')));
  registerBaseItems(JSON.parse(fs.readFileSync(path.join(data, 'poe2-bases.json'), 'utf8')));
});
const lookup = (id: string) => getGemById('poe2', id);
function definition(name: string): GemDefinition {
  const def = catalog.find(g => g.name.en === name || g.id === name);
  if (!def) throw new Error(`Missing gem: ${name}`);
  return def;
}
function group(names: string[], id = 'main'): SkillGroup {
  return { id, label: id, enabled: true, mainActiveSkillIndex: 1, gems: names.map((name, i) => ({
    ...inst(definition(name).id), instanceId: `${id}-${i}`,
  })) };
}
function build(names: string[], index = 1, staff = 'Wrapped Quarterstaff'): Build {
  const b = createEmptyBuild('poe2');
  b.level = 90;
  b.skills = [group(names)];
  b.mainSkillGroupId = 'main';
  b.skills[0]!.mainActiveSkillIndex = index;
  b.config.enemyLevel = 1;
  b.config.enemyIsBoss = 'None';
  b.config.enemyArmour = 0;
  b.config.enemyEvasion = 0;
  const weapon = getBaseItemStats(staff, 0, 'poe2')?.weapon;
  if (weapon) {
    b.items.staff = { id: 'staff', name: staff, baseName: staff,
      rarity: 'NORMAL', slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [], sockets: '', weaponStats: weapon };
    b.equipped['Weapon 1'] = 'staff';
  }
  return b;
}
function effects(names: string[]) {
  return enumerateGroupActiveSkills('poe2', group(names), lookup).filter(e => e.def.supportContext);
}
function imported(b: Build): Build { return xmlToBuild(buildToPobXml(b)); }

describe('XML item source annotations', () => {
  const taggedImplicits = ['{enchant}10% increased Damage', '{desecrated}12% increased Spell Damage'];
  const taggedExplicits = ['{crafted}+30 to maximum Life', '{fractured}+20% to Fire Resistance'];
  const clean = (line: string) => line.replace(/\{[^}]+\}/g, '');
  it.each(['poe1', 'poe2'] as const)('preserves all four sources from arrays and rawText in %s', game => {
    for (const source of ['arrays', 'rawText']) {
      let b = createEmptyBuild(game);
      b.items.ring = { id: 'ring', name: 'Source Test', baseName: 'Gold Ring', rarity: 'RARE',
        slotType: 'Ring 1', quality: 0, sockets: '',
        implicits: source === 'arrays' ? [...taggedImplicits] : taggedImplicits.map(clean),
        explicits: source === 'arrays' ? [...taggedExplicits] : taggedExplicits.map(clean),
        ...(source === 'rawText' ? { rawText: ['Rarity: RARE', 'Source Test', 'Gold Ring', 'Implicits: 2',
          ...taggedImplicits, ...taggedExplicits].join('\n') } : {}),
      };
      b.equipped['Ring 1'] = 'ring';
      const original = structuredClone(b.items.ring);
      for (let cycle = 0; cycle < 3; cycle++) {
        const xml = buildToPobXml(b);
        for (const line of [...taggedImplicits, ...taggedExplicits]) expect(xml).toContain(line);
        if (cycle === 0) expect(b.items.ring).toEqual(original);
        b = xmlToBuild(xml);
        const item = b.items[b.equipped['Ring 1']!]!;
        expect(item.implicits).toEqual(taggedImplicits.map(clean));
        expect(item.explicits).toEqual(taggedExplicits.map(clean));
        for (const line of [...taggedImplicits, ...taggedExplicits]) expect(item.rawText).toContain(line);
      }
    }
  });

  it('keeps duplicate sources separate and exports only current modifiers', () => {
    const b = createEmptyBuild('poe2');
    b.items.ring = { id: 'ring', name: 'Source Test', baseName: 'Gold Ring', rarity: 'RARE',
      slotType: 'Ring 1', quality: 0, sockets: '', implicits: [],
      explicits: ['10% increased Damage', '10% increased Damage', '+40 to maximum Life'],
      rawText: ['Rarity: RARE', 'Source Test', 'Gold Ring', 'Implicits: 0', '10% increased Damage',
        '{desecrated}10% increased Damage', '{crafted}+30 to maximum Life', '{fractured}+20% to Fire Resistance'].join('\n'),
    };
    b.equipped['Ring 1'] = 'ring';
    const xml = buildToPobXml(b);
    expect(xml).toContain('Implicits: 0\n10% increased Damage\n{desecrated}10% increased Damage\n+40 to maximum Life');
    expect(xml).not.toContain('{crafted}');
    expect(xml).not.toContain('{fractured}');
    expect(buildToPobXml(xmlToBuild(xml))).toContain('{desecrated}10% increased Damage');
  });

  it.each([
    ['{crafted}{range:1}{corruptedRange:2}+(10-20) to maximum Life', '', '{crafted}{corruptedRange:2}{range:1}+(10-20) to maximum Life', '+40 to maximum Life'],
    ['{fractured}{tags:life}+(10-20) to maximum Life', 'Catalyst: Flesh\nCatalystQuality: 20\n', '{fractured}{tags:life}+(10-20) to maximum Life', '+18 to maximum Life'],
    ['{desecrated}+(10-20) to maximum Life', '<ModRange range="1" id="1"/>\n', '{desecrated}{range:1}+(10-20) to maximum Life', '+20 to maximum Life'],
  ])('preserves the source of parser-resolved %s', (rawLine, metadata, expectedXmlLine, expectedResolved) => {
    const b = createEmptyBuild('poe2');
    b.items.ring = { id: 'ring', name: 'Source Test', baseName: 'Gold Ring', rarity: 'RARE',
      slotType: 'Ring 1', quality: 0, sockets: '', implicits: [], explicits: ['+1 to maximum Life'] };
    b.equipped['Ring 1'] = 'ring';
    const xml = buildToPobXml(b).replace('Implicits: 0\n+1 to maximum Life',
      `${metadata}Implicits: 0\n${rawLine}`);
    const restored = xmlToBuild(xml);
    expect(restored.items[restored.equipped['Ring 1']!]?.explicits).toEqual([expectedResolved]);
    expect(buildToPobXml(restored)).toContain(expectedXmlLine);
    const reimported = imported(restored);
    expect(reimported.items[reimported.equipped['Ring 1']!]?.explicits).toEqual([expectedResolved]);
    expect(buildToPobXml(reimported)).toContain(expectedXmlLine);
  });

  it('ignores source tags on inactive item variants', () => {
    const b = createEmptyBuild('poe2');
    b.items.ring = { id: 'ring', name: 'Source Test', baseName: 'Gold Ring', rarity: 'RARE',
      slotType: 'Ring 1', quality: 0, sockets: '', implicits: [], explicits: ['10% increased Damage'],
      variant: 2, rawText: ['Rarity: RARE', 'Source Test', 'Gold Ring', 'Variant: First', 'Variant: Second',
        'Implicits: 0', '{variant:1}10% increased Damage', '{variant:1}{crafted}10% increased Damage',
        '{variant:2}{desecrated}10% increased Damage'].join('\n') };
    b.equipped['Ring 1'] = 'ring';
    const xml = buildToPobXml(b);
    expect(xml).toContain('{desecrated}10% increased Damage');
    expect(xml).not.toContain('{crafted}');
  });
});

describe('PoB2 cce19dde player Energy sources', () => {
  function castOnCritical(source: string[]) {
    const b = build(['Cast on Critical', 'Comet'], 1, 'Lunar Quarterstaff');
    b.tree.allocatedNodeIds = [];
    b.config.enemyLevel = 82;
    b.config.usePowerCharges = false;
    b.config.enemyShocked = false;
    b.config.customMods = '+400 to Spirit';
    if (!source.includes('Hand of Chayula')) delete b.equipped['Weapon 1'];
    b.skills.push(group(source, 'source'));
    return b;
  }

  function addSpellslingerWand(b: Build, skillGroup: SkillGroup) {
    b.items.wand = {
      id: 'wand', rarity: 'NORMAL', name: 'Dueling Wand', baseName: 'Dueling Wand', slotType: 'Weapon 1',
      quality: 0, implicits: ['Grants Skill: Level 18 Spellslinger'], explicits: [],
    };
    b.equipped['Weapon 1'] = 'wand';
    skillGroup.source = 'Item:wand:Dueling Wand';
    skillGroup.slot = 'Weapon 1';
    Object.assign(skillGroup.gems[0]!, { fromItem: true, level: 18 });
  }

  // LuaJIT probes disable Quarterstaff Strike to isolate Hand of Chayula.
  // Skyfall uses a level 78 enemy with Monster Power 18.
  it.each([
    { source: ['Hand of Chayula'], enemyLevel: 73, monsterPower: 20, rate: 0.000137254902 },
    { source: ['Hand of Chayula', 'Despair'], enemyLevel: 73, monsterPower: 20, rate: 0.000137254902 },
    { source: ['Skyfall'], enemyLevel: 78, monsterPower: 18, rate: 0.000459317585 },
  ])('uses the player hit from $source to trigger Comet', ({ source, enemyLevel, monsterPower, rate }) => {
    const b = castOnCritical(source);
    b.config.enemyLevel = enemyLevel;
    b.config.rawInputs = { monsterPower };
    const out = calculateBuild(b).offence;
    expect(out.mainSkillName.en).toBe('Comet');
    expect(out.triggerSource).toBe(source[0]);
    expect(out.triggerRate).toBeCloseTo(rate, 8);
    expect(out.totalDps).toBeGreaterThan(0);
  });

  it('keeps attack supports when selecting Hand of Chayula with a socketed Curse', () => {
    const b = castOnCritical(['Hand of Chayula', 'Despair']);
    const baseline = calculateBuild(b).offence.triggerRate!;
    b.skills[1]!.gems.push(inst(definition('Rapid Attacks I').id));
    expect(calculateBuild(b).offence.triggerRate).toBeGreaterThan(baseline);
  });

  it('uses the player hit from Pounce to trigger Comet', () => {
    const b = castOnCritical(['Pounce']);
    b.items.talisman = {
      id: 'talisman', name: 'Changeling Talisman', baseName: 'Changeling Talisman', rarity: 'NORMAL',
      slotType: 'Weapon 1', quality: 0, implicits: [], explicits: [],
    };
    b.equipped['Weapon 1'] = 'talisman';
    const out = calculateBuild(b).offence;
    expect(out.triggerSource).toBe('Pounce');
    expect(out.triggerRate).toBeGreaterThan(0);
  });

  it.each([
    { source: ['Skeletal Warrior'] },
    { source: ['Wardbound Minions'] },
    { source: ['Dead Ringer'] },
    { source: ['Dead Ringer', 'Spark'] },
    { source: ['Demon Magus', 'Spark'] },
    { source: ['Animus Splinters', 'Spark'] },
    { source: ['Cast on Dodge', 'Skyfall'] },
    { source: ['Spellslinger', 'Skyfall'] },
    { source: ['Spell Totem', 'Spark'] },
  ])('excludes minion hits and wrapped payloads from $source', ({ source }) => {
    const b = castOnCritical(source);
    if (source[0] === 'Spellslinger') addSpellslingerWand(b, b.skills[1]!);
    const out = calculateBuild(b).offence;
    expect(out.mainSkillName.en).toBe('Comet');
    expect(out.triggerRate).toBe(0);
    expect(out.totalDps).toBe(0);
  });

  it('excludes companion-owned Spark in Dead Ringer from Cast on Critical and Spellslinger while preserving standalone Spark and Full DPS', () => {
    const soloCoc = calculateBuild(castOnCritical(['Spark'])).offence;
    expect(soloCoc.triggerSource).toBe('Spark');
    expect(soloCoc.triggerRate).toBeGreaterThan(0);

    const cocWithDeadRinger = castOnCritical(['Dead Ringer', 'Spark']);
    cocWithDeadRinger.skills[0]!.includeInFullDps = true;
    cocWithDeadRinger.skills[1]!.includeInFullDps = true;
    const cocDeadRingerOut = calculateBuild(cocWithDeadRinger).offence;
    expect(cocDeadRingerOut.triggerRate).toBe(0);
    expect(cocDeadRingerOut.totalDps).toBe(0);
    expect(cocDeadRingerOut.fullDps).toBeGreaterThan(0);

    cocWithDeadRinger.skills.push(group(['Spark'], 'solo-spark'));
    const cocWithBoth = calculateBuild(cocWithDeadRinger).offence;
    expect(cocWithBoth.triggerSource).toBe('Spark');
    expect(cocWithBoth.triggerRate).toBe(soloCoc.triggerRate);
    expect(cocWithBoth.totalDps).toBeGreaterThan(0);

    const slinger = build(['Spellslinger', 'Skyfall'], 2);
    slinger.config.customMods = '+400 to Spirit';
    addSpellslingerWand(slinger, slinger.skills[0]!);
    slinger.skills.push(group(['Dead Ringer', 'Spark'], 'companion'));
    const slingerDeadRinger = calculateBuild(slinger);
    expect(slingerDeadRinger.offence.triggerRate).toBe(0);
    expect(slingerDeadRinger.offence.totalDps).toBe(0);
    expect(slingerDeadRinger.offence.minionOffence).toBeUndefined();
    expect(slingerDeadRinger.allies?.some(a => a.gemId === 'poe2_skyfall')).toBe(false);

    slinger.skills.push(group(['Spark'], 'solo-spark'));
    const slingerWithSolo = calculateBuild(slinger);
    expect(slingerWithSolo.offence.triggerSource).toBe('Spark');
    expect(slingerWithSolo.offence.triggerRate).toBeGreaterThan(0);
    expect(slingerWithSolo.allies?.some(a => a.gemId === 'poe2_skyfall' && a.activeCount === 12)).toBe(true);
  });

  it('keeps unwrapped co-grouped skills eligible while excluding Hand of Chayula wrapped Curses from Spellslinger', () => {
    const soloSkyfall = calculateBuild(castOnCritical(['Skyfall'])).offence;
    expect(calculateBuild(castOnCritical(['Dead Ringer', 'Skyfall'])).offence.triggerRate).toBe(soloSkyfall.triggerRate);
    expect(calculateBuild(castOnCritical(['Spell Totem', 'Skyfall'])).offence.triggerRate).toBe(soloSkyfall.triggerRate);

    const soloSpark = calculateBuild(castOnCritical(['Spark'])).offence;
    const handAndSpark = calculateBuild(castOnCritical(['Hand of Chayula', 'Spark'])).offence;
    expect(handAndSpark.triggerSource).toBe('Spark');
    expect(handAndSpark.triggerRate).toBe(soloSpark.triggerRate);

    const slingerWithHandCurse = build(['Spellslinger', 'Comet'], 2, 'Lunar Quarterstaff');
    addSpellslingerWand(slingerWithHandCurse, slingerWithHandCurse.skills[0]!);
    slingerWithHandCurse.skills.push(group(['Hand of Chayula', 'Despair'], 'hand-curse'));
    expect(calculateBuild(slingerWithHandCurse).offence.triggerRate).toBe(0);
  });

  it.each(['Skyfall', 'Wardbound Minions'])('uses the player spell cast of %s for Spellslinger', source => {
    const b = build(['Spellslinger', 'Comet']);
    addSpellslingerWand(b, b.skills[0]!);
    b.skills.push(group([source], 'source'));
    const out = calculateBuild(b).offence;
    expect(out.triggerSource).toBe(source);
    expect(out.triggerRate).toBeGreaterThan(0);
    expect(out.energyPerSecond).toBeCloseTo(20 * 1.51, 8);
  });
});

describe('PoB2 d6633d64 end-to-end triggers', () => {
  it('calculates catalog Comet at 1/2.4 casts per second without extra TotalCastTime', () => {
    const b = build(['Comet']);
    for (const candidate of [b, imported(b)]) {
      const out = calculateBuild(candidate).offence;
      expect(out.speed).toBe(0.42);
      expect(out.triggerRate).toBeUndefined();
      expect(out.averageHit).toBeGreaterThan(0);
      expect(out.hitDps).toBeCloseTo(out.averageHit / 2.4, 0);
    }
  });

  it.each([1, 2])('uses the complete Cast on Dodge payload cost for active index %s', index => {
    const b = build(['Cast on Dodge', 'Comet', 'Spark'], index);
    for (const candidate of [b, imported(b)]) {
      const out = calculateBuild(candidate).offence;
      expect(out.maxEnergy).toBe(310);
      expect(out.energyCostTotal).toBe(310);
      expect(out.triggerRate).toBeCloseTo(4 / 99, 6);
      expect(out.speed).toBe(0.04);
      expect(out.hitDps).toBeCloseTo(out.averageHit * out.triggerRate!, 0);
      expect(out.totalDps).toBeGreaterThan(0);
    }
  });

  it('applies Energy Retention per payload and player Energy and movement modifiers', () => {
    const b = build(['Cast on Dodge', 'Comet', 'Spark']);
    const baseline = calculateBuild(b).offence;
    b.skills[0]!.gems.push({ ...inst(definition('Energy Retention').id), instanceId: 'retention' });
    const retained = calculateBuild(b).offence;
    expect(retained.maxEnergy).toBe(310);
    const expectedMetres = [...poe2EnergyRefundOutcomes([240, 70], 0.35)]
      .reduce((sum, [refund, probability]) => sum + probability * Math.ceil((310 - refund) / 3.14), 0);
    expect(retained.triggerRate).toBeCloseTo(4 / expectedMetres, 10);
    b.config.customMods = 'Meta Skills gain 100% increased Energy\n100% increased Movement Speed';
    const boosted = calculateBuild(b).offence;
    expect(boosted.energyPerSecond!).toBeGreaterThan(retained.energyPerSecond!);
    expect(boosted.triggerRate!).toBeGreaterThan(retained.triggerRate!);
  });

  it('passes action speed independently from movement speed into Dodge rolls', () => {
    const b = build(['Cast on Dodge', 'Comet', 'Spark']);
    b.config.customMods = '25% faster Dodge Roll\n10% increased Action Speed';
    const out = calculateBuild(b).offence;
    expect(out.energyPerSecond).toBeCloseTo(2 * 1.57 * 4 * Math.sqrt(1.25) * 1.1, 8);
    expect(out.triggerRate).toBeCloseTo(4 * Math.sqrt(1.25) * 1.1 / 99, 8);
  });

  it.each(['Cast on Critical', 'Cast on Elemental Ailment'])
    ('uses ordinary source groups for %s and ignores meta-only sources', meta => {
      const b = build([meta, 'Comet']);
      b.skills.push(group(['Wind Blast', 'Spark'], 'source'));
      const out = calculateBuild(b).offence;
      expect(out.triggerRate).toBeGreaterThan(0);
      expect(out.energyPerSecond).toBeGreaterThan(0);
      b.skills[1]!.gems.unshift({ ...inst(definition('Cast on Dodge').id), instanceId: 'other-meta' });
      expect(calculateBuild(b).offence.triggerRate).toBe(0);
    });

  it('restricts melee-hit energy sources to melee skills', () => {
    const meta = gem('melee-meta', 'Melee Hit Meta', { skillData: { energyPerPowerOnMeleeHit: 1 } });
    const input = { meta: { def: meta, inst: inst(meta.id) }, payloads: [
      { def: definition('Comet'), inst: inst(definition('Comet').id) },
    ] };
    expect(resolvePoe2EnergyTrigger({ ...input, sources: [
      { name: 'Spark', hitRate: 10, critChance: 9 },
    ] }).triggered).toBe(false);
    expect(resolvePoe2EnergyTrigger({ ...input, sources: [
      { name: 'Wind Blast', hitRate: 2, critChance: 5, melee: true },
    ] }).triggerRate).toBeCloseTo(2 / 12, 8);
  });

  it.each(['default', 'custom', 'capacitor'])('handles Elemental Invocation capacity: %s', mode => {
    const b = build(['Elemental Invocation', 'Comet', 'Comet', 'Spark']);
    b.skills.push(group(['Spark'], 'source'));
    if (mode === 'custom') b.config.customMods = 'Invocated skills have 30% increased Maximum Energy';
    if (mode === 'capacitor') b.skills[0]!.gems.push({ ...inst(definition('Energy Capacitor').id), instanceId: 'capacitor' });
    for (const candidate of [b, imported(b)]) {
      const out = calculateBuild(candidate).offence;
      expect(out.maxEnergy).toBe(550);
      expect(out.energyCostTotal).toBe(550);
      if (mode === 'default') {
        expect(out.triggerRate).toBe(0);
        expect(out.triggerInfoMessage).toContain('cannot store enough Energy');
        expect(out.speed).toBe(0);
      } else {
        expect(out.triggerRate).toBeGreaterThan(0);
        expect(out.energyPerSecond).toBeGreaterThan(0);
        expect(out.triggerRateCap).toBeGreaterThan(0);
      }
    }
  });
});

describe('catalog support context selection and Full DPS', () => {
  it.each(['Mana Flare', 'Fan The Flames I', 'Fan The Flames II'])('selects Spell and Attack variants for %s', support => {
    expect(effects(['Spark', support]).map(e => e.def.supportContext)).toEqual(['spell']);
    expect(effects(['Wind Blast', support]).map(e => e.def.supportContext)).toEqual(['attack']);
    for (const [active, context] of [['Spark', 'Spell'], ['Wind Blast', 'Attack']]) {
      const b = build([active!, support], 2);
      for (const candidate of [b, imported(b)]) {
        const out = calculateBuild(candidate).offence;
        expect(out.mainSkillName.en).toContain(`(${context})`);
      }
    }
  });

  it('retains both supported Mana Flare contexts and evaluates both', () => {
    expect(effects(['Spark', 'Wind Blast', 'Mana Flare']).map(e => e.def.supportContext)).toEqual(['spell', 'attack']);
    expect(calculateBuild(build(['Spark', 'Wind Blast', 'Mana Flare'], 3)).offence.mainSkillName.en).toContain('(Spell)');
    expect(calculateBuild(build(['Spark', 'Wind Blast', 'Mana Flare'], 4)).offence.mainSkillName.en).toContain('(Attack)');
  });

  it('checks compatibility per support, not the union of all active contexts', () => {
    // Spark is not Wind: only the Wind Blast attack supports Fan the Flames.
    expect(effects(['Spark', 'Wind Blast', 'Mana Flare', 'Fan The Flames I']).map(e => e.def.altIds?.[0]))
      .toEqual(['TriggeredManaFlarePlayer', 'TriggeredManaFlareAttackPlayer', 'TriggeredFanTheFlamesPlayer']);
    expect(effects(['Cloud Of Vipers', 'Spark']).map(e => e.def.altIds?.[0])).toEqual(['CloudOfVipersAttackPlayer']);
    expect(effects(['Gas Arrow', 'Cloud Of Vipers']).map(e => e.def.supportContext)).toEqual(['attack']);
  });

  it('keeps each standalone support instance first effect, including incompatible skills', () => {
    expect(effects(['Mana Flare', 'Cloud Of Vipers']).map(e => e.def.altIds?.[0]))
      .toEqual(['TriggeredManaFlarePlayer', 'CloudOfVipersAttackPlayer']);
    expect(effects(['Mana Flare', 'Mana Flare'])).toHaveLength(2);
    expect(effects(['Cloud Of Vipers'])).toHaveLength(1);
    for (const names of [['Cloud Of Vipers'], ['Spark', 'Cloud Of Vipers']]) {
      const b = build(names, names.length);
      for (const candidate of [b, imported(b)]) {
        expect(calculateBuild(candidate).offence.mainSkillName.en).toBe('Cloud Of Vipers (Attack)');
      }
    }
  });

  it.each(['Fan The Flames I', 'Fan The Flames II', 'Cloud Of Vipers'])
    ('retains both contexts of %s only when both satisfy its own requirements', support => {
      // Controlled active definitions supply both contexts for Wind/gas requirements;
      // the support and all secondary effects still come from the real catalog.
      const spark = definition('Spark');
      const wind = definition('Wind Blast');
      const withRequirements = (def: GemDefinition) => ({ ...def,
        skillTypes: [...(def.skillTypes ?? []), 'Hit', 'Wind', 'CreatesGasCloud'],
      });
      const variants = enumerateGroupActiveSkills('poe2', group(['Spark', 'Wind Blast', support]),
        id => id === spark.id ? withRequirements(spark) : id === wind.id ? withRequirements(wind) : lookup(id));
      expect(new Set(variants.filter(e => e.def.supportContext).map(e => e.def.supportContext)))
        .toEqual(new Set(['attack', 'spell']));
      const disabled = group(['Spark', support]);
      disabled.gems[1]!.enabled = false;
      expect(enumerateGroupActiveSkills('poe2', disabled, lookup)).toHaveLength(1);
    });

  it('inherits the supported active level regardless of gem order', () => {
    for (const names of [['Mana Flare', 'Spark'], ['Spark', 'Mana Flare']]) {
      const b = build(names, 2);
      b.skills[0]!.gems.find(g => g.gemId === definition('Spark').id)!.level = 15;
      b.skills[0]!.gems.find(g => g.gemId === definition('Mana Flare').id)!.level = 1;
      expect(enumerateGroupActiveSkills('poe2', b.skills[0]!, lookup)[1]!.inst.level).toBe(15);
      expect(calculateBuild(b).offence.mainSkillLevel).toBe(15);
    }
  });

  it('Mana Flare uses current Mana and cannot trigger from a CoC payload', () => {
    const b = build(['Spark', 'Mana Flare'], 2);
    const full = calculateBuild(b);
    expect(full.offence.mainSkillName.en).toBe('Mana Flare (Spell)');
    expect(full.offence.triggerRate).toBeGreaterThan(0);
    const hitsPerCooldown = Math.max(Math.ceil(roundPoe2Cooldown(1) / 0.7 - 1e-9), 1);
    expect(full.offence.triggerRate).toBeCloseTo(1 / ((hitsPerCooldown - 1 + 1 / 0.09) * 0.7), 8);
    expect(full.offence.damageByType.Fire.average).toBeGreaterThan(0);
    b.config.rawInputs = { ...b.config.rawInputs, currentManaPercentage: 50 };
    const half = calculateBuild(b);
    expect(half.offence.damageByType.Fire.average / full.offence.damageByType.Fire.average).toBeCloseTo(0.5, 2);
    const coc = build(['Cast on Critical', 'Comet', 'Mana Flare'], 2);
    coc.skills.push(group(['Spark'], 'source'));
    const out = calculateBuild(coc).offence;
    expect(out.mainSkillName.en).toBe('Mana Flare (Spell)');
    expect(out.triggerRate).toBeUndefined();
    expect(out.speed).toBe(0);
  });

  it('uses Mana Burst on-use metadata instead of Mana Flare on-critical metadata', () => {
    const effects = resolvePoe2SupportGrantedEffects(definition('Mana Burst'), lookup);
    expect(effects).toHaveLength(2);
    for (const effect of effects) {
      expect(effect.skillData).toMatchObject({ triggerOnCrit: 0, triggerOnUse: 1,
        requiresFullMana: 1, manaFlareCurrentManaPct: 25 });
    }
  });

  it.each([['Spark', 'Mana Flare'], ['Cast on Dodge', 'Comet', 'Spark']])('Full DPS includes each retained skill once: %j', (...names) => {
    const b = build(names);
    const entries = enumerateGroupActiveSkills('poe2', b.skills[0]!, lookup);
    const outputs = entries.map((_, i) => {
      b.skills[0]!.mainActiveSkillIndex = i + 1;
      return calculateBuild(b).offence;
    });
    b.skills[0]!.mainActiveSkillIndex = 1;
    b.skills[0]!.includeInFullDps = true;
    const out = calculateBuild(b).offence;
    expect(out.fullDpsBreakdown).toHaveLength(2);
    expect(out.fullDpsBreakdown?.map(row => row.skillName.en)).toEqual(outputs.map(o => o.mainSkillName.en));
    expect(out.fullDps).toBeCloseTo(outputs.reduce((sum, o) => sum + o.hitDps + o.poisonDps, 0) + Math.max(...outputs.map(o => o.igniteDps)) + Math.max(...outputs.map(o => o.bleedDps)), 0);
    b.skills[0]!.mainActiveSkillIndex = 2;
    expect(calculateBuild(b).offence.fullDps).toBe(out.fullDps);
  });

  it('keeps exact upstream Fan the Flames contexts, cooldowns and level multipliers', () => {
    for (const name of ['Fan The Flames I', 'Fan The Flames II']) {
      const [spell, attack] = resolvePoe2SupportGrantedEffects(definition(name), lookup);
      expect(spell).toMatchObject({ supportContext: 'spell', cooldown: 0.1, baseDamage: { Fire: [196, 294] } });
      expect(attack).toMatchObject({ supportContext: 'attack', cooldown: 0.1, attackDamageMultiplierPct: 163 });
      expect(attack!.levelScaling![12]!.attackDamageMultiplierPct).toBe(100);
      expect(spell!.modFlags & ModFlag.Spell).not.toBe(0);
      expect(spell!.attackDamageMultiplierPct).toBeUndefined();
      expect(spell!.levelScaling![20]!.attackDamageMultiplierPct).toBeUndefined();
      expect(attack!.modFlags & ModFlag.Attack).not.toBe(0);
    }
  });

  it('keeps the selected secondary of a single legacy gem as one Full DPS contribution', () => {
    const b = build(['Artillery Ballista']);
    b.skills[0]!.includeInFullDps = true;
    for (const index of [1, 2]) {
      b.skills[0]!.mainActiveSkillIndex = index;
      expect(calculateBuild(b).offence.fullDpsBreakdown).toHaveLength(1);
    }
  });

  it('encodes all catalog dual-context effect IDs explicitly', () => {
    const supports = catalog.filter(g => (g.additionalGrantedEffectIds?.length ?? 0) >= 2);
    for (const support of supports) {
      expect(resolvePoe2SupportGrantedEffects(support, lookup), support.name.en).toHaveLength(support.additionalGrantedEffectIds!.length);
    }
  });
});

function selectEffect(b: Build, effectId: string) {
  const entries = enumerateGroupActiveSkills('poe2', b.skills[0]!, lookup);
  const index = entries.findIndex(entry => entry.def.altIds?.includes(effectId));
  expect(index, effectId).toBeGreaterThanOrEqual(0);
  b.skills[0]!.mainActiveSkillIndex = index + 1;
  return calculateBuild(b).offence;
}

describe('PoE 2 corpse explosions and isolated support triggers', () => {
  it('uses the v0.26.0 Bone Shrapnel radius and scales area without duplicating Full DPS', () => {
    const b = build(['Fireball', 'Bone Shrapnel']);
    b.config.rawInputs = { detonateDeadCorpseLife: 10000, conditionEnemyPinned: true };
    b.skills[0]!.includeInFullDps = true;
    const entry = enumerateGroupActiveSkills('poe2', b.skills[0]!, lookup)
      .find(e => e.def.altIds?.includes('TriggeredBoneShrapnelPlayer'))!;
    // PoB2 3d6df1a6 sup_int.lua: active_skill_base_area_of_effect_radius = 20.
    expect(entry.def.skillData?.radius).toBe(20);
    const resolved = resolveActiveSkillPartAndStats(entry.def, entry.inst, b.skills[0]!, 20,
      { game: 'poe2', corpseLife: 10000 });
    expect(resolved.skillData.radius).toBe(20);
    const base = selectEffect(b, 'TriggeredBoneShrapnelPlayer');
    expect(base.averageHit).toBe(3390);
    expect(base.areaOfEffectMod).toBe(1);
    expect(Number(resolved.skillData.radius) / 10 * Math.sqrt(base.areaOfEffectMod!)).toBe(2);
    const contribution = (out: typeof base) => {
      const rows = out.fullDpsBreakdown!.filter(row => row.skillName.en === base.mainSkillName.en);
      expect(rows).toHaveLength(1);
      return rows[0]!.dps;
    };
    expect(contribution(base)).toBe(2825);

    b.config.customMods = '100% increased Area of Effect';
    const expanded = calculateBuild(b).offence;
    expect(expanded.areaOfEffectMod).toBe(2);
    expect(Number(resolved.skillData.radius) / 10 * Math.sqrt(expanded.areaOfEffectMod!)).toBeCloseTo(2 * Math.sqrt(2));
    expect(expanded.averageHit).toBe(base.averageHit);
    expect(contribution(expanded)).toBe(2825);

    b.config.customMods += '\n100% increased Area Damage';
    const damaged = calculateBuild(b).offence;
    expect(damaged.averageHit).toBe(6780);
    expect(damaged.areaOfEffectMod).toBe(2);
    expect(contribution(damaged)).toBe(5650);
  });

  it('preserves the selected Bone Shrapnel effect and average hit through XML', () => {
    const b = build(['Fireball', 'Bone Shrapnel']);
    b.config.rawInputs = { detonateDeadCorpseLife: 10000, conditionEnemyPinned: true };
    const original = selectEffect(b, 'TriggeredBoneShrapnelPlayer');
    const restored = imported(b);
    expect(restored.skills[0]!.mainActiveSkillIndex).toBe(b.skills[0]!.mainActiveSkillIndex);
    const out = calculateBuild(restored).offence;
    expect(out.mainSkillName.en).toBe('Bone Shrapnel');
    expect(out.averageHit).toBe(3390);
    expect(out.averageHit).toBe(original.averageHit);
  });

  it.each([
    ['Wind Blast', 'Fan The Flames I', 'TriggeredFanTheFlamesPlayer'],
    ['Tornado', 'Fan The Flames II', 'TriggeredFanTheFlamesSpellPlayerTwo'],
  ])('requires Ignite for %s + %s', (active, support, effectId) => {
    const b = build([active, support]);
    expect(selectEffect(b, effectId).triggerRate).toBe(0);
    b.config.rawInputs = { conditionEnemyIgnited: true };
    expect(selectEffect(b, effectId).triggerRate).toBeGreaterThan(0);
  });

  it('keeps Ignite, Pin and critical trigger conditions independent in one group', () => {
    const b = build(['Wind Blast', 'Fan The Flames I', 'Mana Flare', 'Bone Shrapnel']);
    const manaRate = selectEffect(b, 'TriggeredManaFlareAttackPlayer').triggerRate;
    expect(manaRate).toBeGreaterThan(0);
    expect(selectEffect(b, 'TriggeredFanTheFlamesPlayer').triggerRate).toBe(0);
    expect(selectEffect(b, 'TriggeredBoneShrapnelPlayer').triggerRate).toBe(0);
    b.config.rawInputs = { conditionEnemyIgnited: true };
    expect(selectEffect(b, 'TriggeredFanTheFlamesPlayer').triggerRate).toBeGreaterThan(0);
    expect(selectEffect(b, 'TriggeredManaFlareAttackPlayer').triggerRate).toBe(manaRate);
    expect(selectEffect(b, 'TriggeredBoneShrapnelPlayer').triggerRate).toBe(0);
    b.config.rawInputs.conditionEnemyPinned = true;
    expect(selectEffect(b, 'TriggeredBoneShrapnelPlayer').triggerRate).toBeGreaterThan(0);
  });

  it('excludes equipped weapon damage and weapon Mana scaling from non-weapon attacks', () => {
    const b = build(['Wind Blast', 'Fan The Flames I', 'Mana Flare']);
    b.config.rawInputs = { conditionEnemyIgnited: true };
    const fan = selectEffect(b, 'TriggeredFanTheFlamesPlayer');
    const mana = selectEffect(b, 'TriggeredManaFlareAttackPlayer');
    expect(fan.damageByType.Physical.max).toBe(0);
    b.items.staff!.weaponStats = { ...b.items.staff!.weaponStats!, physicalMin: 10000, physicalMax: 20000,
      elementalDamage: { Fire: [10000, 20000], Cold: [10000, 20000] } };
    b.items.staff!.explicits.push('Attacks with this Weapon have Added Physical Damage equal to 10% to 20% of maximum Mana');
    const changedFan = selectEffect(b, 'TriggeredFanTheFlamesPlayer');
    const changedMana = selectEffect(b, 'TriggeredManaFlareAttackPlayer');
    expect(changedFan.damageByType).toEqual(fan.damageByType);
    expect(changedMana.damageByType).toEqual(mana.damageByType);
  });

  it.each([
    ['Spark', 'TriggeredManaFlarePlayer'], ['Wind Blast', 'TriggeredManaFlareAttackPlayer'],
  ])('uses current Mana alone for Mana Flare from %s', (active, effectId) => {
    const b = build([active, 'Mana Flare']);
    const full = selectEffect(b, effectId);
    expect(full.damageByType.Physical.min).toBe(0);
    expect(full.damageByType.Physical.max).toBe(0);
    expect(full.damageByType.Fire.min).toBeGreaterThan(0);
    b.config.rawInputs = { currentManaPercentage: 50 };
    expect(Math.abs(selectEffect(b, effectId).damageByType.Fire.min - full.damageByType.Fire.min / 2)).toBeLessThanOrEqual(1);
    b.skills[0]!.mainActiveSkillIndex = 1;
    const source = calculateBuild(b).offence;
    // Spark has a 0.7s exact cast interval; attacks expose a rounded display
    // speed, so infer their exact interval from this unmodified weapon fixture.
    const interval = active === 'Spark' ? 0.7 : 1 / (b.items.staff!.weaponStats!.attacksPerSecond *
      (definition(active).attackSpeedMultiplier ?? 1) * source.hitChance / 100);
    const hits = Math.max(Math.ceil(roundPoe2Cooldown(1) / interval - 1e-9), 1);
    expect(full.triggerRate).toBeCloseTo(1 / ((hits - 1 + 100 / source.critChance) * interval), 6);
  });

  it.each([
    ['Bone Shrapnel', 'TriggeredBoneShrapnelPlayer', 'Physical', 2500, 'conditionEnemyPinned'],
    ['Frozen Spite', 'TriggeredSupportFrozenSpiteIceFragmentPlayer', 'Cold', 1000, 'conditionEnemyFrozen'],
  ] as const)('uses corpse life for %s and includes its damage in Full DPS', (support, effectId, type, damage, condition) => {
    const b = build(['Fireball', support]);
    b.config.rawInputs = { detonateDeadCorpseLife: 10000, [condition]: true };
    const entry = enumerateGroupActiveSkills('poe2', b.skills[0]!, lookup).find(e => e.def.altIds?.includes(effectId))!;
    const resolved = resolveActiveSkillPartAndStats(entry.def, entry.inst, b.skills[0]!, 20,
      { game: 'poe2', corpseLife: 10000 });
    expect(resolved.baseDamage[type]).toEqual([damage, damage]);
    const secondary = selectEffect(b, effectId);
    expect(secondary.damageByType[type].min).toBeGreaterThan(0);
    expect(secondary.hitDps).toBeGreaterThan(0);
    b.skills[0]!.includeInFullDps = true;
    const full = calculateBuild(b).offence;
    expect(full.fullDpsBreakdown).toHaveLength(2);
    expect(full.fullDpsBreakdown?.find(row => row.skillName.en === secondary.mainSkillName.en)?.dps).toBeGreaterThan(0);
  });

  it('supports Gale with Fan the Flames II and uses its repeating hit interval', () => {
    const b = build(['Tornado', "Lundara's Gale", 'Fan The Flames II']);
    const gale = selectEffect(b, 'TriggeredLundarasGalePlayer');
    expect(gale.hitDps / gale.averageHit).toBeCloseTo(1 / 0.66, 3);
    expect(selectEffect(b, 'TriggeredFanTheFlamesSpellPlayerTwo').triggerRate).toBe(0);
    b.config.rawInputs = { conditionEnemyIgnited: true };
    expect(selectEffect(b, 'TriggeredFanTheFlamesSpellPlayerTwo').triggerRate).toBeCloseTo(1 / 0.66, 6);
  });

  it('adds secondary support contexts and inherits their source levels in either gem order', () => {
    for (const names of [
      ['Wind Blast', "Lundara's Gale", 'Fan The Flames II'],
      ['Fan The Flames II', "Lundara's Gale", 'Wind Blast'],
    ]) {
      const g = group(names);
      g.gems.find(gem => gem.gemId === definition('Wind Blast').id)!.level = 15;
      g.gems.find(gem => gem.gemId === definition('Fan The Flames II').id)!.level = 1;
      const out = enumerateGroupActiveSkills('poe2', g, id => {
        const def = lookup(id);
        return def?.id === definition('Wind Blast').id
          ? { ...def, skillTypes: [...def.skillTypes!, 'Storm'] } : def;
      });
      const fan = out.filter(entry => entry.def.altIds?.some(id => id.startsWith('TriggeredFanTheFlames')));
      expect(new Set(fan.map(entry => entry.def.supportContext))).toEqual(new Set(['spell', 'attack']));
      expect(fan.map(entry => entry.inst.level)).toEqual([15, 15]);
      const gale = out.find(entry => entry.def.altIds?.includes('TriggeredLundarasGalePlayer'))!;
      expect(gale.supportedBy).toContain(g.gems.find(gem => gem.gemId === definition('Fan The Flames II').id)!.instanceId);
      expect(gale.supportedBy).not.toContain(gale.supportInstanceId);
    }
  });

  it('scopes the Fiery Death Ignite requirement and 60% chance to its own effect', () => {
    const b = build(['Fireball', 'Fiery Death', 'Mana Flare']);
    const mana = selectEffect(b, 'TriggeredManaFlarePlayer').triggerRate;
    expect(selectEffect(b, 'TriggeredFieryDeathPlayer').triggerRate).toBe(0);
    b.config.rawInputs = { conditionEnemyIgnited: true };
    expect(selectEffect(b, 'TriggeredFieryDeathPlayer').triggerRate).toBeCloseTo(0.6 / definition('Fireball').castTime!, 6);
    expect(selectEffect(b, 'TriggeredManaFlarePlayer').triggerRate).toBe(mana);
  });

  it('applies Elemental Invocation alternate quality only with GemlingQuality', () => {
    const b = build(['Elemental Invocation', 'Comet']);
    b.skills[0]!.gems[0]!.quality = 20;
    b.skills.push(group(['Spark'], 'source'));
    const normal = calculateBuild(b).offence;
    b.config.customMods = 'Gem Quality grants Socketed Skills an additional effect';
    const alternate = calculateBuild(b).offence;
    expect(alternate.averageHit / normal.averageHit).toBeCloseTo(1.2, 4);
    b.skills[0]!.gems[0]!.quality = 0;
    expect(calculateBuild(b).offence.averageHit).toBe(normal.averageHit);
  });

  it.each(['poe2_rapidreposition', 'poe2_bolsteredbulwark', 'poe2_ferventcry'])('safely calculates Squire command %s', id => {
    expect(() => calculateBuild(build([id]))).not.toThrow();
  });

  it('prefers the socketable Unleash support over the staff-granted spell', () => {
    const found = findGemByName('poe2', 'Unleash');
    expect(found?.id).toBe('poe2_supportunleashplayer');
    expect(found?.category).toBe('support');
  });

  it('exports all 40 Decay levels, applies/removes rates and Profane Decay metadata', () => {
    for (const name of ['Essence Drain', 'Contagion', 'Profane Ritual']) {
      const def = definition(name);
      expect(def.skillTypes).toContain('AppliesDecay');
      const levels = (name === 'Essence Drain' ? def.parts?.[1]?.levels : def.levelScaling)!;
      expect(Object.keys(levels)).toHaveLength(40);
      expect(levels[1]?.skillData?.decayPerSecond).toBeGreaterThan(0);
      expect(levels[40]?.skillData?.decayPerSecond).toBeGreaterThan(Number(levels[1]!.skillData!.decayPerSecond));
    }
    const decay = resolvePoe2SupportGrantedEffects(definition('Decaying Hex'), lookup)[0]!;
    expect(decay.name).toEqual({ en: 'Profane Decay', zh: '亵渎腐朽', zhTw: '褻瀆腐朽' });
    expect(decay.skillData).toMatchObject({ duration: 8, decayPerSecond: 11896 / 60 });
    expect(decay.levelScaling?.[40]?.skillData?.decayPerSecond).toBeGreaterThan(0);
    expect(definition('Soulrend').parts?.[1]?.skillData?.duration).toBe(0.8);
    expect(definition('Soul Extraction').levelScaling?.[40]?.skillData?.decayRemovedPerSecond).toBeGreaterThan(0);
    expect(definition('Decay').compiledMods).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'DecayInflicted', type: 'MORE', value: 100 }),
    ]));
  });
});

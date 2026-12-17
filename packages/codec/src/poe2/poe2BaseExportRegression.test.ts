import { beforeAll, describe, expect, it } from 'vitest';
import { createSamplePoe2Build, getGemsForGame, getTreeForGame, registerTreeData, registerBaseItems, resolveBaseItemName, setRegisteredGems } from '@webpob/data';
import type { Item } from '@webpob/core';
import { formatItemToPobText, parseItemText } from '../itemParser.js';
import { buildToPobXml, xmlToBuild, encodeBuildToPobCode, importBuildFromCode } from '../pobCode.js';
import { normalizeStatLineToEn, normalizeStatLineToPoe2En } from '@webpob/i18n';

function item(overrides: Partial<Item> = {}): Item {
  return { id: 'synthetic', name: 'Synthetic Armour', baseName: '圣礼束衣', rarity: 'RARE', slotType: 'Body Armour', quality: 20,
    armourStats: { energyShield: 874 }, implicits: [], explicits: ['+100 to maximum Life'], ...overrides };
}

beforeAll(() => registerBaseItems({ game: 'poe2', count: 7, bases: {
  'Sacramental Robe': { a: [0, 0, 153, 0] },
  'Baroque Gloves': { a: [0, 0, 61, 0] },
  'Luxurious Slippers': { a: [0, 0, 71, 0] },
  'Blacksteel Crest Shield': { a: [256, 0, 71, 25] },
  'Omen Crest Shield': { a: [100, 0, 30, 25] },
  'Aegis Buckler': { a: [0, 148, 0, 20] },
  'Synthetic Vestments': { zh: '合成法衣', a: [0, 0, 100, 0] },
} }));

describe('PoE 2 canonical bases for Desktop PoB exports', () => {
  const martialFlags = ['haveMountainsTeachings', 'hollowFormChannelDps', 'hollowBellsTriggerDps'] as const;

  it('omits unset and disabled Martial Artist inputs from existing exports', () => {
    const build = createSamplePoe2Build();
    for (const value of [undefined, false]) {
      for (const key of martialFlags) build.config[key] = value;
      const xml = buildToPobXml(build);
      for (const key of martialFlags) expect(xml).not.toContain(`<Input name="${key}"`);
    }
  });

  it('round-trips Martial Artist combat flags and Whirling Assault stages through XML and share codes', () => {
    const original = getGemsForGame('poe2');
    setRegisteredGems('poe2', [...original, { ...original[0]!, id: 'poe2_whirlingassault',
      name: { en: 'Whirling Assault', zh: '回旋击' }, category: 'active' }]);
    try {
      const build = createSamplePoe2Build();
      for (const key of martialFlags) build.config[key] = true;
      build.skills = [{ id: 'whirling', label: 'Whirling Assault', slot: 'Body Armour', enabled: true,
        gems: [{ instanceId: 'whirling-1', gemId: 'poe2_whirlingassault', nameSpec: 'Whirling Assault',
          level: 20, quality: 20, enabled: true, stageCount: 5 }] }];
      build.mainSkillGroupId = 'whirling';
      build.skillSets = undefined;
      const xml = buildToPobXml(build);
      for (const key of martialFlags) expect(xml).toContain(`<Input name="${key}" boolean="true" />`);
      expect(xml).toContain('skillStageCount="5"');
      for (const imported of [xmlToBuild(xml), importBuildFromCode(encodeBuildToPobCode(build)).build]) {
        for (const key of martialFlags) {
          expect(imported.config[key]).toBe(true);
          expect(imported.config.rawInputs?.[key]).toBe(true);
        }
        expect(imported.skills[0]?.gems[0]).toMatchObject({ gemId: 'poe2_whirlingassault', stageCount: 5 });
      }
      const disabled = xmlToBuild(xml.replaceAll('boolean="true"', 'boolean="false"'));
      for (const key of martialFlags) expect(disabled.config[key]).toBe(false);
      for (const key of martialFlags) expect(buildToPobXml(disabled)).not.toContain(`<Input name="${key}"`);
    } finally {
      setRegisteredGems('poe2', original);
    }
  });

  it('omits unset poe2MartyrPassivePoint and round-trips explicit true/false overrides in PoE 2 XML and share codes', () => {
    const build = createSamplePoe2Build();
    delete build.config.poe2MartyrPassivePoint;
    expect(buildToPobXml(build)).not.toContain('poe2MartyrPassivePoint');

    for (const value of [false, true] as const) {
      build.config.poe2MartyrPassivePoint = value;
      const xml = buildToPobXml(build);
      expect(xml).toContain(`<Input name="poe2MartyrPassivePoint" boolean="${value}" />`);
      expect(xmlToBuild(xml).config.poe2MartyrPassivePoint).toBe(value);
      expect(importBuildFromCode(encodeBuildToPobCode(build)).build.config.poe2MartyrPassivePoint).toBe(value);
    }

    const poe1Build = {
      ...build,
      game: 'poe1' as const,
      config: {
        ...build.config,
        poe2MartyrPassivePoint: true,
        rawInputs: { ...(build.config.rawInputs ?? {}), poe2MartyrPassivePoint: true },
      },
    };
    expect(buildToPobXml(poe1Build)).not.toContain('poe2MartyrPassivePoint');
  });

  it('exports canonical boss, shock and charge config names and accepts legacy names', () => {
    const build = createSamplePoe2Build();
    Object.assign(build.config, { enemyIsBoss: 'Guardian', enemyShocked: true, shockValue: 37,
      powerCharges: 0, frenzyCharges: 5, enduranceCharges: 7 });
    const xml = buildToPobXml(build);
    expect(xml).toContain('name="enemyIsBoss" string="Boss"');
    expect(xml).toContain('name="conditionEnemyShocked" boolean="true"');
    expect(xml).toContain('name="conditionShockEffect" number="37"');
    expect(xml).toContain('name="overridePowerCharges" number="0"');
    for (const candidate of [xml, xml.replace('string="Boss"', 'string="Guardian"')
      .replaceAll('conditionEnemyShocked', 'enemyShocked').replaceAll('conditionShockEffect', 'shockValue')
      .replaceAll('overridePowerCharges', 'powerCharges').replaceAll('overrideFrenzyCharges', 'frenzyCharges')
      .replaceAll('overrideEnduranceCharges', 'enduranceCharges')]) {
      expect(xmlToBuild(candidate).config).toMatchObject({ enemyIsBoss: 'Guardian', enemyShocked: true,
        shockValue: 37, powerCharges: 0, frenzyCharges: 5, enduranceCharges: 7 });
    }
    const poe1 = buildToPobXml({ ...build, game: 'poe1' });
    expect(poe1).toContain('name="enemyIsBoss" string="Guardian"');
    expect(poe1).toContain('name="conditionEnemyShocked" boolean="true"');
    expect(poe1).toContain('name="conditionShockEffect" number="37"');
    expect(poe1).toContain('name="powerCharges"');
  });

  it('round trips Uber boss identity', () => {
    const build = createSamplePoe2Build();
    build.config.enemyIsBoss = 'Pinnacle';
    build.config.rawInputs = { __enemyIsUber: true };
    const xml = buildToPobXml(build);
    expect(xml).toContain('name="enemyIsBoss" string="Uber"');
    expect(buildToPobXml(xmlToBuild(xml))).toContain('name="enemyIsBoss" string="Uber"');
  });

  it('normalizes custom modifiers without item-only scaling and preserves comments and tags', () => {
    const build = createSamplePoe2Build();
    build.config.customMods = '# 5% increased Critical Strike Chance\n{crafted}暴击几率提高 5%\n+10% to Global Critical Strike Multiplier\n+3 to Evasion Rating per Level';
    const expected = '# 5% increased Critical Strike Chance\n{crafted}5% increased Critical Hit Chance\n10% increased Critical Damage Bonus\n+3 to Evasion Rating per Level';
    expect(xmlToBuild(buildToPobXml(build)).config.customMods).toBe(expected);
    expect(xmlToBuild(buildToPobXml({ ...build, game: 'poe1' })).config.customMods).toBe(build.config.customMods);
  });

  it.each(['Elemental Damage', 'Damage of all Elements'])('expands all-elemental gain (%s) and counts implicit lines once', suffix => {
    const source = item({ baseName: 'Diamond', implicits: [`{crafted}Gain 15% of Damage as Extra ${suffix}`, '+10 to Intelligence'],
      explicits: ['Gain 7% of Damage as Extra Fire Damage'] });
    const text = formatItemToPobText(source, 'poe2');
    expect(text).toContain('Implicits: 4');
    for (const type of ['Fire', 'Cold', 'Lightning']) expect(text).toContain(`{crafted}Gain 15% of Damage as Extra ${type} Damage`);
    const parsed = parseItemText(text, 'synthetic', 'poe2')!;
    expect(parsed.implicits).toHaveLength(4);
    expect(parsed.explicits).toEqual(['Gain 7% of Damage as Extra Fire Damage']);
    expect(formatItemToPobText(parsed, 'poe2').match(/Gain 15%/g)).toHaveLength(3);
    expect(formatItemToPobText(source, 'poe1')).toContain('Implicits: 2');
    const build = createSamplePoe2Build();
    build.config.customMods = `Gain 15% of Damage as Extra ${suffix}`;
    const roundTrip = xmlToBuild(buildToPobXml(build));
    expect(roundTrip.config.customMods.split('\n')).toHaveLength(3);
    expect(xmlToBuild(buildToPobXml(roundTrip)).config.customMods).toBe(roundTrip.config.customMods);
  });

  it.each(['Evasion Rating', 'maximum Energy Shield', 'Armour', 'Runic Ward'])('exports local per-level %s using unscalable player-level syntax', defence => {
    const source = item({ explicits: [`+3 to ${defence} per Level`] });
    const expected = `{unscalable}Has +3 to ${defence} per player level`;
    expect(formatItemToPobText(source, 'poe2')).toContain(expected);
    expect(normalizeStatLineToPoe2En(expected, { item: true })).toBe(expected);
    expect(formatItemToPobText(source, 'poe1')).toContain(`+3 to ${defence} per Level`);
  });

  it.each([['poe2_playerdefault1hmace', 'Melee1HMacePlayer'], ['poe2_playerdefaultspear', 'MeleeSpearPlayer'],
    ['poe2_playerdefaultspearthrow', 'SpearThrowPlayer']])('exports canonical skillId for %s while respecting explicit IDs', (id, upstream) => {
    const build = createSamplePoe2Build();
    const gem = build.skills[0]!.gems[0]!;
    gem.gemId = id;
    delete gem.skillIdAttr;
    expect(buildToPobXml(build)).toContain(`skillId="${upstream}"`);
    expect(buildToPobXml({ ...build, game: 'poe1' })).not.toContain(`skillId="${upstream}"`);
    gem.skillIdAttr = 'ExplicitPlayer';
    expect(buildToPobXml(build)).toContain('skillId="ExplicitPlayer"');
  });

  it('resolves canonical item-granted and default skill IDs from catalog aliases', () => {
    const original = getGemsForGame('poe2');
    const seed = original[0]!;
    setRegisteredGems('poe2', [...original,
      { ...seed, id: 'poe2_syntheticitemskill', altIds: ['SkillGemSynthetic', 'SyntheticGrantedPlayer'] },
      { ...seed, id: 'poe2_playerdefaultbow', altIds: ['PlayerDefaultBow', 'MeleeBowPlayer'] },
    ]);
    try {
      const build = createSamplePoe2Build();
      const gem = build.skills[0]!.gems[0]!;
      delete gem.skillIdAttr;
      gem.gemId = 'poe2_playerdefaultbow';
      expect(buildToPobXml(build)).toContain('skillId="MeleeBowPlayer"');
      gem.gemId = 'poe2_syntheticitemskill';
      gem.fromItem = true;
      expect(buildToPobXml(build)).toContain('skillId="SyntheticGrantedPlayer"');
      gem.fromItem = false;
      build.skills[0]!.source = 'Item:synthetic';
      expect(buildToPobXml(build)).toContain('skillId="SyntheticGrantedPlayer"');
    } finally {
      setRegisteredGems('poe2', original);
    }
  });

  it('transports active additive node overrides once, with safe fallback when an extension is removed', () => {
    const original = getTreeForGame('poe2');
    const seed = Object.values(original.nodes)[0]!;
    const ids = [51001, 51002, 51003, 51004];
    registerTreeData({ ...original, nodes: { ...original.nodes, ...Object.fromEntries(ids.map(id => [id,
      { ...seed, id, kind: 'small', stats: id === 51004 ? ['10% increased Damage'] : ['+5 to any Attribute'] }])) } });
    try {
      const build = createSamplePoe2Build();
      Object.assign(build.tree, { treeVersion: original.version, allocatedNodeIds: [51001, 51004],
        weaponSet1NodeIds: [51002], weaponSet2NodeIds: [51003], nodeOverrides: {
          51001: { stats: ['5% increased Armour, Evasion and Energy Shield'] },
          51002: { stats: ['5% increased Damage'] }, 51003: { stats: ['7% increased Damage'] },
          51004: { stats: ['10% increased Damage', '5% increased maximum Life'] },
        } });
      build.config.customMods = '12% increased Damage';
      const xml = buildToPobXml(build);
      expect(xml).toContain('# [WebPoB:NodeOverride:51001:1]');
      expect(xml).toContain('# [WebPoB:NodeOverride:51002:1]');
      expect(xml).not.toContain('# [WebPoB:NodeOverride:51003:1]');
      expect(xml).toContain('# [WebPoB:NodeOverride:51004:1]\n5% increased maximum Life');
      const imported = xmlToBuild(xml);
      expect(imported.tree.nodeOverrides).toEqual(build.tree.nodeOverrides);
      expect(imported.config.customMods).toBe('12% increased Damage');
      expect(buildToPobXml(imported).match(/# \[WebPoB:NodeOverride:51001:1\]/g)).toHaveLength(1);
      const fallback = xmlToBuild(xml.replace(/<Override\b[\s\S]*?<\/Override>/g, ''));
      expect(fallback.config.customMods).toContain('5% increased Armour, Evasion and Energy Shield');
      build.activeWeaponSet = 2;
      expect(buildToPobXml(build)).toContain('# [WebPoB:NodeOverride:51003:1]');
      expect(buildToPobXml(build)).not.toContain('# [WebPoB:NodeOverride:51002:1]');
      expect(buildToPobXml({ ...build, game: 'poe1' })).not.toContain('# [WebPoB:NodeOverride:');
    } finally {
      registerTreeData(original);
    }
  });
  it.each([
    ['5% increased Critical Strike Chance', '5% increased Critical Hit Chance'],
    ['10% increased Critical Strike Chance for Spells', '10% increased Critical Hit Chance for Spells'],
    ['+10% to Global Critical Strike Multiplier', '10% increased Critical Damage Bonus'],
    ['-10% to Global Critical Strike Multiplier', '10% reduced Critical Damage Bonus'],
    ['暴击几率提高 5%', '5% increased Critical Hit Chance'],
    ['42% increased effect of Suffix Modifiers', '42% increased Effect of Suffixes'],
    ['60% increased effect of Socketed Items', '60% increased effect of Socketed Augment Items'],
    ['Companions deal 82% increased Damage to Marked Enemies', 'Companions deal 82% increased Damage to your Marked targets'],
    ['Minion Command Skills have 30% increased Cooldown Recovery Rate', 'Minions have 30% increased Cooldown Recovery Rate for Command Skills'],
    ['Minion Skills have 8% increased Reservation Efficiency', '8% increased Reservation Efficiency of Minion Skills'],
    ['Companion Skills have 15% increased Reservation Efficiency', '15% increased Reservation Efficiency of Companion Skills'],
    ['Gain Ailment Threshold equal to 10% of Maximum Energy Shield', 'Gain additional Ailment Threshold equal to 10% of Maximum Energy Shield'],
    ['14% increased Recoup Effect Speed', '14% increased speed of Recoup Effects'],
    ['12% increased Spell Damage with Triggered Spells', 'Triggered Spells deal 12% increased Spell Damage'],
    ['25% increased Magnitude of Aura Skills', '25% increased Aura Magnitudes'],
    ['15% increased Reservation Efficiency of Meta Skills', 'Meta Skills have 15% increased Reservation Efficiency'],
    ['8% increased Energy gained by Meta Skills', 'Meta Skills gain 8% increased Energy'],
    ['19% increased Area of Effect of Attack Skills', '19% increased Area of Effect for Attacks'],
    ['Offering Skills have 12% increased Effect', 'Offering Skills have 12% increased Buff effect'],
    ['Small Passive Skills in Radius have 25% increased Effect', '25% increased effect of Small Passive Skills in Radius'],
    ['Jewel Socket Passive Skills containing Corrupted Magic Jewels have 42% increased Effect', '42% increased Effect of Jewel Socket Passive Skills containing Corrupted Magic Jewels'],
    ['50% chance to fire an additional Projectile', '+50% Surpassing chance to fire an additional Projectile'],
    ['Spell Skills have 25% chance to fire 2 additional Projectiles', '25% chance for Spell Skills to fire 2 additional Projectiles'],
    ['You take no Extra Damage from Critical Hits', 'Take no Extra Damage from Critical Hits'],
    ['50% reduced Extra Damage taken from Critical Hits', 'You take 50% reduced Extra Damage from Critical Hits'],
    ['Spells that Cost Life Gain 105% of Damage as Extra Physical Damage', 'Gain 105% of Damage as Extra Physical Damage with Spells that Cost Life'],
  ])('uses upstream PoE 2 wording for %s', (source, canonical) => {
    expect(normalizeStatLineToPoe2En(source)).toBe(canonical);
    expect(normalizeStatLineToPoe2En(canonical)).toBe(canonical);
  });

  it('normalizes each gameplay line and preserves established non-critical import aliases', () => {
    const source = '{rune}5% increased Critical Strike Chance\nMinion Command Skills have 30% increased Cooldown Recovery Rate';
    expect(normalizeStatLineToPoe2En(source)).toBe('{rune}5% increased Critical Hit Chance\nMinions have 30% increased Cooldown Recovery Rate for Command Skills');
    expect(normalizeStatLineToPoe2En('95% increased effect of Socketed Items', { target: 'import' })).toBe('95% increased effect of Socketed Items');
    expect(normalizeStatLineToPoe2En('5% increased Critical Strike Chance', { target: 'import' })).toBe('5% increased Critical Hit Chance');
  });

  it('keeps the legacy PoE 1 normalization and XML wording', () => {
    expect(normalizeStatLineToEn('暴击几率提高 5%')).toBe('5% increased Critical Strike Chance');
    const source = item({ baseName: 'Diamond', explicits: ['5% increased Critical Strike Chance', '+10% to Global Critical Strike Multiplier'] });
    const build = createSamplePoe2Build();
    build.items = { [source.id]: source };
    const poe1 = buildToPobXml({ ...build, game: 'poe1' });
    expect(poe1).toContain('5% increased Critical Strike Chance');
    expect(poe1).toContain('+10% to Global Critical Strike Multiplier');
    const poe2 = buildToPobXml(build);
    expect(poe2).toContain('5% increased Critical Hit Chance');
    expect(poe2).toContain('10% increased Critical Damage Bonus');
    expect(source.explicits[0]).toBe('5% increased Critical Strike Chance');
  });

  it('preserves modifier tags and the upstream 0_5 Oasis keystone for From Nothing', () => {
    const source = item({ baseName: 'Diamond', name: 'From Nothing', rarity: 'UNIQUE',
      implicits: ['{rune}5% increased Critical Strike Chance'],
      explicits: ['Passives in radius of Oasis can be Allocated without being connected to your tree'] });
    const build = createSamplePoe2Build();
    build.items = { [source.id]: source };
    const xml = buildToPobXml(build);
    expect(xml).toContain('Radius: Small');
    expect(xml).toContain('{rune}5% increased Critical Hit Chance');
    expect(xml).toContain('Passives in radius of Oasis can be Allocated without being connected to your tree');
  });

  it.each([
    ['圣礼束衣', 'Sacramental Robe'], ['巴洛克手套', 'Baroque Gloves'], ['奢华便鞋', 'Luxurious Slippers'],
    ['邪恶束衣', 'Vile Robe'], ['预兆权杖', 'Omen Sceptre'], ['罪孽权杖', 'Rattling Sceptre'], ['红玉', 'Ruby'],
    ['融冰咒符', 'Thawing Charm'], ['融冰护符', 'Thawing Charm'], ['终极生命药剂', 'Ultimate Life Flask'],
    ['终极魔力药剂', 'Ultimate Mana Flask'], ['非凡魔力药剂', 'Transcendent Mana Flask'],
    ['滑布外衣', 'Sleek Jacket'], ['瓦尔护手', 'Vaal Mitts'], ['瓦尔手套', 'Vaal Gloves'],
    ['宏伟护腕', 'Grand Bracers'], ['军官手甲', 'Commander Gauntlets'], ['圣洁法器', 'Sacred Focus'],
    ['灰烬树皮魔符', 'Ashbark Talisman'],
  ])('resolves the CN base %s', (base, canonical) => {
    expect(resolveBaseItemName(base, 'poe2')).toBe(canonical);
    expect(formatItemToPobText(item({ baseName: base }), 'poe2').split('\n')[2]).toBe(canonical);
  });

  it('accepts localized names from an enriched base contract', () => {
    expect(resolveBaseItemName('合成法衣', 'poe2')).toBe('Synthetic Vestments');
  });

  it('keeps imported total defence headers authoritative when resolving a Chinese base', () => {
    const parsed = parseItemText('Rarity: RARE\nSynthetic Armour\n圣礼束衣\nQuality: 20\nEnergy Shield: 874\nImplicits: 0\n100% increased Energy Shield', 'armour', 'poe2')!;
    expect(parsed.baseName).toBe('Sacramental Robe');
    expect(parsed.armourStats?.energyShield).toBe(874);
    expect(parsed.localStatsPrecomputed).toBe(true);
    expect(formatItemToPobText(parsed, 'poe2')).toContain('Energy Shield: 874');
  });

  it.each([
    ['充沛之终极生命药剂', 'Ultimate Life Flask'],
    ['丰盛终极魔力药剂之充能', 'Ultimate Mana Flask'],
    ['Bubbling Ultimate Life Flask of Recovery', 'Ultimate Life Flask'],
    ['恢弘融冰咒符之恢复', 'Thawing Charm'],
  ])('exports a Magic item using its canonical base instead of its display name: %s', (name, canonical) => {
    const source = item({ name, baseName: name, rarity: 'MAGIC', slotType: 'Flask 1', armourStats: undefined });
    const text = formatItemToPobText(source, 'poe2');
    expect(text.split('\n')[1]).toBe(canonical);
    expect(parseItemText(text, 'magic', 'poe2')?.baseName).toBe(canonical);
  });

  it('replaces a generic Shield with a valid base of the same defence types without changing totals', () => {
    const source = item({ baseName: 'Shield', slotType: 'Weapon 2', quality: 0,
      armourStats: { armour: 256, energyShield: 71, blockChance: 25 } });
    const text = formatItemToPobText(source, 'poe2');
    expect(text.split('\n')[2]).toBe('Blacksteel Crest Shield');
    expect(text).toContain('Armour: 256');
    expect(text).toContain('Energy Shield: 71');
    expect(text).toContain('Chance to Block: 25%');
    expect(source.baseName).toBe('Shield');
    expect(source.armourStats).toEqual({ armour: 256, energyShield: 71, blockChance: 25 });
  });

  it.each([['Buckler', 'Aegis Buckler'], ['Quiver', 'Blunt Quiver'], ['Focus', 'Antler Focus']])(
    'exports the generic %s using a valid PoE 2 base', (baseName, expected) => {
      const text = formatItemToPobText(item({ baseName, slotType: 'Weapon 2', quality: 0,
        armourStats: baseName === 'Buckler' ? { evasion: 148, blockChance: 20 } : undefined }), 'poe2');
      expect(text.split('\n')[2]).toBe(expected);
    },
  );

  it('passes the build game through XML serialization and keeps Rune/Bonded metadata together', () => {
    const source = item({ runes: ['Fox Idol'], implicits: ['Bonded: +5% to Quality of all Skills'] });
    const build = createSamplePoe2Build();
    build.items = { [source.id]: source };
    build.equipped = { 'Body Armour': source.id };
    const xml = buildToPobXml(build);
    expect(xml).toContain('Sacramental Robe');
    expect(xml).not.toContain('圣礼束衣');
    expect(xml).toContain('Rune: Fox Idol');
    expect(xml).toContain('{rune}Bonded: +5% to Quality of all Skills');
  });

  it('restores a missing local Sceptre Spirit roll from the authoritative total header', () => {
    const source = item({ baseName: '预兆权杖', slotType: 'Weapon 1', armourStats: undefined, quality: 0,
      implicits: ['+153 to Spirit'], explicits: ['+20 to Intelligence'] });
    const text = formatItemToPobText(source, 'poe2');
    expect(text).toContain('Omen Sceptre');
    expect(text).toContain('Spirit: 153');
    expect(text).toContain('53% increased Spirit');
    expect(source.explicits).toEqual(['+20 to Intelligence']);
    source.explicits = ['53% increased Spirit'];
    expect(formatItemToPobText(source, 'poe2').match(/53% increased Spirit/g)).toHaveLength(1);
  });

  it('omits synthetic poe2_playerdefault gemId when exporting default weapon skills so PoB2 resolves skillId', () => {
    const original = getGemsForGame('poe2');
    const seed = original[0]!;
    setRegisteredGems('poe2', [
      ...original,
      {
        ...seed,
        id: 'poe2_playerdefault1hmace',
        altIds: ['Melee1HMacePlayer'],
        name: { en: 'Mace Strike', zh: '重锤打击' },
        category: 'active',
        color: 'red',
        tags: ['attack', 'melee'],
      },
    ]);
    try {
      const build = createSamplePoe2Build();
      build.skills = [{
        id: 'g1',
        label: 'Mace Strike',
        slot: 'Weapon 1',
        enabled: true,
        gems: [{
          instanceId: 'g1_1',
          gemId: 'poe2_playerdefault1hmace',
          level: 20,
          quality: 20,
          enabled: true,
        }],
      }];
      build.mainSkillGroupId = 'g1';
      const xml = buildToPobXml(build);
      expect(xml).toContain('<Gem skillId="Melee1HMacePlayer" nameSpec="Mace Strike" level="20" quality="20" enabled="true"');
      expect(xml).not.toContain('gemId="poe2_playerdefault1hmace"');
      const roundTripped = xmlToBuild(xml);
      expect(roundTripped.skills[0]?.gems[0]?.gemId).toBe('poe2_playerdefault1hmace');
      expect(roundTripped.skills[0]?.gems[0]?.level).toBe(20);
    } finally {
      setRegisteredGems('poe2', original);
    }
  });

  it('exports canonical upstream skillId and omits internal poe2_* gemId for shapeshift/non-gem skills so PoB2 does not fall back to Punch', () => {
    const original = getGemsForGame('poe2');
    setRegisteredGems('poe2', [
      {
        id: 'poe2_wolfshred',
        game: 'poe2',
        altIds: ['SkillGemWolfShred', 'WolfShred', 'WolfShredPlayer'],
        name: { en: 'Shred', zh: '撕裂' },
        category: 'active',
        color: 'white',
        tags: ['attack', 'melee', 'shapeshift'],
        modFlags: 0,
        keywordFlags: 0,
        stats: [],
      },
      {
        id: 'poe2_clustertrap',
        game: 'poe2',
        altIds: ['ClusterTrap', 'ClusterTrapPlayer', 'SkillGemClusterTrap'],
        name: { en: 'Cluster Trap', zh: '散射陷阱' },
        category: 'active',
        color: 'green',
        tags: ['attack', 'trap'],
        modFlags: 0,
        keywordFlags: 0,
        stats: [],
      },
    ]);
    try {
      const build = createSamplePoe2Build();
      build.skills = [{
        id: 'g1',
        label: 'Shred',
        enabled: true,
        gems: [{
          instanceId: 'g1_1',
          gemId: 'poe2_wolfshred',
          level: 19,
          quality: 20,
          enabled: true,
        }],
      }, {
        id: 'g2',
        label: 'Cluster Trap',
        enabled: true,
        gems: [{
          instanceId: 'g2_1',
          gemId: 'poe2_clustertrap',
          level: 20,
          quality: 0,
          enabled: true,
        }],
      }];
      build.mainSkillGroupId = 'g1';
      const xml = buildToPobXml(build);
      expect(xml).toContain('skillId="WolfShredPlayer"');
      expect(xml).not.toContain('gemId="poe2_wolfshred"');
      // Regular multi-effect gems keep gemId/nameSpec and do not emit secondary skillId
      expect(xml).toContain('gemId="poe2_clustertrap"');
      expect(xml).not.toContain('skillId="ClusterTrapPlayer"');
      const roundTripped = xmlToBuild(xml);
      expect(roundTripped.skills[0]?.gems[0]?.gemId).toBe('poe2_wolfshred');
      expect(roundTripped.skills[0]?.gems[0]?.level).toBe(19);
      expect(roundTripped.skills[1]?.gems[0]?.gemId).toBe('poe2_clustertrap');
    } finally {
      setRegisteredGems('poe2', original);
    }
  });

  it('exports canonical skillId without internal gemId for tierless PoE 2 item/ascendancy skills such as Sigil of Power', () => {
    const original = getGemsForGame('poe2');
    setRegisteredGems('poe2', [
      {
        id: 'poe2_sigilofpower',
        game: 'poe2',
        altIds: ['SigilOfPower', 'SigilOfPowerPlayer', 'SkillGemSigilOfPower'],
        name: { en: 'Sigil of Power', zh: '威能法印' },
        category: 'active',
        color: 'blue',
        gemType: 'Spell',
        tags: ['spell', 'area', 'duration'],
        modFlags: 0,
        keywordFlags: 0,
        stats: [],
      },
      {
        id: 'poe2_icenova',
        game: 'poe2',
        altIds: ['IceNova', 'IceNovaPlayer', 'SkillGemIceNova'],
        name: { en: 'Ice Nova', zh: '冰霜新星' },
        category: 'active',
        color: 'blue',
        gemType: 'Spell',
        uncutTier: 1,
        tags: ['spell', 'cold', 'area'],
        modFlags: 0,
        keywordFlags: 0,
        stats: [],
      },
    ]);
    try {
      const build = createSamplePoe2Build();
      build.skills = [{
        id: 'g1',
        label: 'Sigil of Power',
        enabled: true,
        gems: [{ instanceId: 'g1_1', gemId: 'poe2_sigilofpower', level: 19, quality: 0, enabled: true }],
      }, {
        id: 'g2',
        label: 'Ice Nova',
        enabled: true,
        gems: [{ instanceId: 'g2_1', gemId: 'poe2_icenova', level: 15, quality: 0, enabled: true }],
      }];
      build.mainSkillGroupId = 'g2';
      const xml = buildToPobXml(build);
      expect(xml).toContain('skillId="SigilOfPowerPlayer"');
      expect(xml).not.toContain('gemId="poe2_sigilofpower"');
      expect(xml).toContain('gemId="poe2_icenova"');
      expect(xml).not.toContain('skillId="IceNovaPlayer"');
      const roundTripped = xmlToBuild(xml);
      expect(roundTripped.skills[0]?.gems[0]?.gemId).toBe('poe2_sigilofpower');
      expect(roundTripped.skills[1]?.gems[0]?.gemId).toBe('poe2_icenova');
    } finally {
      setRegisteredGems('poe2', original);
    }
  });
});

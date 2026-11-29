import { describe, expect, it } from 'vitest';
import type { GemDefinition, GemInstance } from '@webpob/core';
import { createSamplePoe2Build } from '@webpob/data';
import { applyFallingThunderChargedToggle, applyGemSkillPart, applyRawConfigInput, applySpiritBuffToggle, localizeSkillPartLabel, martialArtistControls, resolveEffectiveSkillPart, showGemSkillPart, showGemStageCount, spiritAndChargeControls } from './combatControls';

const gem: GemInstance = { instanceId: 'test', gemId: 'test', level: 20, quality: 0, enabled: true };
const def: GemDefinition = { id: 'test', game: 'poe1', name: { en: 'Test', zh: '测试' },
  category: 'active', color: 'red', tags: [], modFlags: 0, keywordFlags: 0, stats: [] };

describe('spirit, charges and skill parts', () => {
  function source(key: string, nameSpec?: string) {
    const build = createSamplePoe2Build();
    build.skills = [{ id: 'group', label: '', enabled: false, statSetIndex: 1,
      gems: [{ ...gem, gemId: key, nameSpec, enabled: false }] }];
    build.config.usePowerCharges = false;
    build.config.powerCharges = 0;
    build.config.rawInputs = { unrelated: 42 };
    return build;
  }
  it.each([
    ['trinity', 'Trinity', 'configResonanceCount', 300], ['elementalconflux', 'Elemental Conflux', '', 0],
    ['chargedstaff', 'Charged Staff', '', 0], ['chargeregulation', 'Charge Regulation', '', 0],
    ['winddancer', 'Wind Dancer', 'windDancerStacks', 4], ['scavengedplating', 'Scavenged Plating', 'scavengedPlatingStacks', 10],
    ['demonform', 'Demon Form', 'inDemonForm', true],
  ] as const)('enables disabled %s imports by canonical id and name', (key, name, input, value) => {
    for (const build of [source(`poe2_${key}`), source('unknown', name)]) {
      expect(spiritAndChargeControls(build).visible).toBe(true);
      expect(spiritAndChargeControls(build).controls.find(c => c.key === key)?.active).toBe(false);
      const next = applySpiritBuffToggle(build, key, true);
      expect(next.skills[0]!.enabled).toBe(true);
      expect(next.skills[0]!.gems[0]!.enabled).toBe(true);
      expect(spiritAndChargeControls(next).controls.find(c => c.key === key)?.active).toBe(true);
      if (input) expect(next.config.rawInputs?.[input]).toBe(value);
      expect(next.config.rawInputs?.unrelated).toBe(42);
      expect(build.skills[0]!.enabled).toBe(false);
      expect(spiritAndChargeControls(applySpiritBuffToggle(next, key, false)).controls.find(c => c.key === key)?.active).toBe(false);
      build.game = 'poe1';
      expect(spiritAndChargeControls(build).visible).toBe(false);
      expect(applySpiritBuffToggle(build, key, true)).toBe(build);
    }
  });
  it('preserves nonzero imported stacks, raw fields and other gems in shared groups', () => {
    const build = source('poe2_winddancer');
    build.skills[0]!.gems.push({ ...gem, instanceId: 'other' });
    const next = applySpiritBuffToggle(applyRawConfigInput(build, 'windDancerStacks', 6), 'winddancer', true);
    expect(next.config.rawInputs).toEqual({ unrelated: 42, windDancerStacks: 6 });
    expect(next.skills[0]!.gems[1]).toBe(build.skills[0]!.gems[1]);
  });
  it('keeps Falling Thunder parts and charged configuration bidirectionally synchronized', () => {
    const build = source('poe2_fallingthunder');
    const next = applyGemSkillPart(build, 'group', 'test', 2);
    expect(next.config).toMatchObject({ usePowerCharges: true, powerCharges: 3 });
    expect(next.skills[0]).toMatchObject({ statSetIndex: 2, gems: [{ skillPart: 2, statSetIndex: 2 }] });
    expect(spiritAndChargeControls(next).controls.find(c => c.key === 'fallingthunder')?.active).toBe(true);
    const off = applyFallingThunderChargedToggle(next, false);
    expect(resolveEffectiveSkillPart(off.skills[0]!.gems[0]!, off.skills[0])).toBe(1);
    expect(applyFallingThunderChargedToggle(off, true).skills).toEqual(next.skills);
    expect(applyGemSkillPart(build, 'group', 'test', NaN).skills[0]!.gems[0]!.skillPart).toBe(1);
    expect(applyGemSkillPart(build, 'group', 'missing', 2).skills).toEqual(build.skills);
    build.game = 'poe1';
    expect(applyGemSkillPart(build, 'group', 'test', 2).skills[0]!.gems[0]!.statSetIndex).toBeUndefined();
  });
  it('resolves gem selections before group selections and shows contextual stages', () => {
    const group = source('test').skills[0]!;
    expect(resolveEffectiveSkillPart(gem)).toBe(1);
    expect(resolveEffectiveSkillPart(gem, { ...group, skillPart: 2 })).toBe(2);
    expect(resolveEffectiveSkillPart({ ...gem, statSetIndex: 3 }, group)).toBe(3);
    expect(resolveEffectiveSkillPart({ ...gem, skillPart: 4, statSetIndex: 3 }, group)).toBe(4);
    const falling = { ...def, id: 'poe2_fallingthunder' };
    expect(showGemStageCount(falling, gem)).toBe(false);
    expect(showGemStageCount(falling, gem, { ...group, statSetIndex: 2 })).toBe(true);
    expect(showGemStageCount({ ...def, id: 'poe2_flickerstrike' }, gem)).toBe(true);
    expect(showGemStageCount({ ...def, altIds: ['FlickerStrikePlayer'] }, gem)).toBe(true);
  });
  it('localizes parts in both games and falls back for unfamiliar labels', () => {
    expect(showGemSkillPart({ ...def, parts: [{ index: 1, name: 'Melee' }, { index: 2, name: 'Projectile' }] })).toBe(true);
    expect(showGemSkillPart({ ...def, category: 'support', parts: [{ index: 1, name: '' }, { index: 2, name: '' }] })).toBe(false);
    for (const name of ['Melee', 'Projectile', 'Projectiles', 'Thrust', 'Serpent', 'Initial Hit', 'Aftershock', 'Explosion', 'Beam', 'Shockwave', 'First Form', 'Second Form', 'Blood', 'Blood Stance', 'Sand', 'Sand Stance']) {
      expect(localizeSkillPartLabel(def, { index: 1, name }, 'en')).toBe(name);
      for (const locale of ['zh-CN', 'zh-TW'] as const) expect(localizeSkillPartLabel(def, { index: 1, name }, locale)).not.toBe(name);
    }
    expect(localizeSkillPartLabel(def, { index: 7, name: '' }, 'en')).toBe('#7');
    expect(localizeSkillPartLabel(def, { index: 7, name: 'Custom' }, 'zh-TW')).toBe('Custom');
  });
});

describe('stage controls', () => {
  it('shows stages for both games by explicit stages, aliases, timing, skill types or known names', () => {
    expect(showGemStageCount(def, gem)).toBe(false);
    expect(showGemStageCount(def, { ...gem, stageCount: 3 })).toBe(true);
    const candidates: GemDefinition[] = [
      { ...def, game: 'poe2', id: 'poe2_whirlingassault' },
      { ...def, altIds: ['WhirlingAssaultPlayer'] },
      { ...def, compiledMods: [{ name: 'TotalAttackTime', value: 1, type: 'BASE', flags: 0, keywordFlags: 0 }] },
      { ...def, skillTypes: ['Channel'] }, { ...def, skillTypes: ['Stages'] },
      ...['Blade Flurry', 'Scourge Arrow', 'Incinerate', 'Divine Ire', 'Flameblast', 'Storm Burst',
        'Winter Orb', 'BV', 'Blade Vortex', 'Reap', 'Exsanguinate'].map(en => ({ ...def, name: { en, zh: '测试' } })),
    ];
    for (const candidate of candidates) {
      expect(showGemStageCount(candidate, gem), candidate.name.en).toBe(true);
      expect(showGemStageCount({ ...candidate, isAuraOrBuff: true }, gem)).toBe(false);
      expect(showGemStageCount({ ...candidate, category: 'support' }, gem)).toBe(false);
    }
    expect(showGemStageCount({ ...def, compiledMods: [{ name: 'TotalAttackTime', value: 0, type: 'BASE', flags: 0, keywordFlags: 0 }] }, gem)).toBe(false);
  });
});

describe('Martial Artist combat controls', () => {
  function build() {
    const result = createSamplePoe2Build();
    result.ascendancyId = '';
    result.skills = [];
    result.items = {};
    result.equipped = {};
    result.config.customMods = '';
    result.tree.allocatedNodeIds = [];
    result.tree.weaponSet1NodeIds = [];
    result.tree.weaponSet2NodeIds = [];
    return result;
  }

  it('shows all controls for Martial Artist and keeps the section exclusive to PoE 2', () => {
    const source = build();
    expect(martialArtistControls(source).visible).toBe(false);
    source.ascendancyId = 'Martial Artist';
    source.config.haveMountainsTeachings = true;
    expect(martialArtistControls(source)).toEqual({ visible: true, mountain: true, form: true, bells: true,
      mountainReady: false, formReady: false, bellsReady: false });
    source.game = 'poe1';
    expect(martialArtistControls(source).visible).toBe(false);
  });

  it.each(['allocatedNodeIds', 'weaponSet1NodeIds', 'weaponSet2NodeIds'] as const)('detects the mountain in %s', key => {
    const source = build();
    source.tree[key] = [51546];
    expect(martialArtistControls(source)).toEqual({ visible: true, mountain: true, form: false, bells: false,
      mountainReady: true, formReady: false, bellsReady: false });
  });

  it.each([
    ['poe2_hollowform', undefined, 'form'], ['unknown', 'Hollow Form', 'form'],
    ['poe2_hollowfocus', undefined, 'bells'], ['poe2_hollowresonance', undefined, 'bells'],
    ['unknown', 'Hollow Focus', 'bells'], ['unknown', 'Hollow Resonance', 'bells'],
  ] as const)('detects granted mechanics from %s / %s', (gemId, nameSpec, control) => {
    const source = build();
    source.skills = [{ id: 'test', label: '', slot: 'Body Armour', enabled: true, gems: [{ ...gem, gemId, nameSpec }] }];
    expect(martialArtistControls(source).visible).toBe(true);
    expect(martialArtistControls(source)[control]).toBe(true);
    const ready = control === 'form' ? 'formReady' : 'bellsReady';
    expect(martialArtistControls(source)[ready]).toBe(true);
    source.skills[0]!.enabled = false;
    expect(martialArtistControls(source)[ready]).toBe(false);
    expect(martialArtistControls(source).visible).toBe(false);
    source.skills[0]!.enabled = true;
    source.skills[0]!.gems[0]!.enabled = false;
    expect(martialArtistControls(source)[ready]).toBe(false);
    expect(martialArtistControls(source).visible).toBe(false);
  });

  it.each([
    ['haveMountainsTeachings', 'mountain'], ['hollowFormChannelDps', 'form'], ['hollowBellsTriggerDps', 'bells'],
  ] as const)('does not treat imported %s as a prerequisite', (key, control) => {
    const source = build();
    source.config[key] = true;
    expect(martialArtistControls(source).visible).toBe(false);
    expect(martialArtistControls(source)[control]).toBe(false);
    source.ascendancyId = 'Martial Artist';
    expect(martialArtistControls(source)).toMatchObject({ mountainReady: false, formReady: false, bellsReady: false });
  });

  it.each([
    'Allocates Way of the Mountain', '分配 高山之道', '配置高山之道',
    "100% Surpassing chance per enemy Power to gain Mountain's Teachings", '获得一层山之教诲',
  ])('detects mountain prerequisites from custom mods and equipped item mods: %s', mod => {
    const source = build();
    source.config.customMods = mod;
    expect(martialArtistControls(source).mountainReady).toBe(true);
    source.config.customMods = '';
    source.items.test = { id: 'test', name: 'Test', baseName: 'Amulet', rarity: 'RARE', slotType: 'Amulet',
      quality: 0, implicits: [mod], explicits: [] };
    expect(martialArtistControls(source).mountainReady).toBe(false);
    source.equipped.Amulet = 'test';
    expect(martialArtistControls(source).mountainReady).toBe(true);
    source.items.test!.implicits = [];
    source.items.test!.explicits = [mod];
    expect(martialArtistControls(source).mountainReady).toBe(true);
  });
});

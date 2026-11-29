import { describe, expect, it } from 'vitest';
import type { GemDefinition, GemInstance } from '@webpob/core';
import { createSamplePoe2Build } from '@webpob/data';
import { martialArtistControls, showGemStageCount } from './combatControls';

const gem: GemInstance = { instanceId: 'test', gemId: 'test', level: 20, quality: 0, enabled: true };
const def: GemDefinition = { id: 'test', game: 'poe1', name: { en: 'Test', zh: '测试' },
  category: 'active', color: 'red', tags: [], modFlags: 0, keywordFlags: 0, stats: [] };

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
    result.tree.allocatedNodeIds = [];
    result.tree.weaponSet1NodeIds = [];
    result.tree.weaponSet2NodeIds = [];
    return result;
  }

  it('shows all controls for Martial Artist and keeps the section exclusive to PoE 2', () => {
    const source = build();
    expect(martialArtistControls(source).visible).toBe(false);
    source.ascendancyId = 'Martial Artist';
    expect(martialArtistControls(source)).toEqual({ visible: true, mountain: true, form: true, bells: true });
    source.game = 'poe1';
    expect(martialArtistControls(source).visible).toBe(false);
  });

  it.each(['allocatedNodeIds', 'weaponSet1NodeIds', 'weaponSet2NodeIds'] as const)('detects the mountain in %s', key => {
    const source = build();
    source.tree[key] = [51546];
    expect(martialArtistControls(source)).toEqual({ visible: true, mountain: true, form: false, bells: false });
  });

  it.each([
    ['poe2_hollowform', undefined, 'form'], ['unknown', 'Hollow Form', 'form'],
    ['poe2_hollowfocus', undefined, 'bells'], ['poe2_hollowresonance', undefined, 'bells'],
  ] as const)('detects granted mechanics from %s / %s', (gemId, nameSpec, control) => {
    const source = build();
    source.skills = [{ id: 'test', label: '', slot: 'Body Armour', enabled: true, gems: [{ ...gem, gemId, nameSpec }] }];
    expect(martialArtistControls(source).visible).toBe(true);
    expect(martialArtistControls(source)[control]).toBe(true);
  });

  it.each([
    ['haveMountainsTeachings', 'mountain'], ['hollowFormChannelDps', 'form'], ['hollowBellsTriggerDps', 'bells'],
  ] as const)('keeps imported enabled %s visible for editing', (key, control) => {
    const source = build();
    source.config[key] = true;
    expect(martialArtistControls(source).visible).toBe(true);
    expect(martialArtistControls(source)[control]).toBe(true);
  });
});

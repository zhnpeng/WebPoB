import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CalcOutput, GemDefinition, GemInstance, SpiritReservationEntry } from '@webpob/core';
import { createSamplePoe2Build, getGemsForGame, registerGemsData, setRegisteredGems, type CompactGemsPayload } from '@webpob/data';
import { applyFallingThunderChargedToggle, applyGenericSpiritSkillToggle, applyGemSkillPart, applyRawConfigInput, applySpiritBuffToggle, buildSpiritSkillRows, getDemandedSpirit, localizeSkillPartLabel, martialArtistControls, resolveEffectiveSkillPart, showGemSkillPart, showGemStageCount, spiritAndChargeControls, spiritSkillStatus } from './combatControls';

const gem: GemInstance = { instanceId: 'test', gemId: 'test', level: 20, quality: 0, enabled: true };
const def: GemDefinition = { id: 'test', game: 'poe1', name: { en: 'Test', zh: '测试' },
  category: 'active', color: 'red', tags: [], modFlags: 0, keywordFlags: 0, stats: [] };

describe('Spirit skill budget rows', () => {
  it('recovers demand above the capped reservation and falls back to skill rows before calculation', () => {
    const calc = (spirit: number, spiritReserved: number, spiritUnreserved: number) =>
      ({ defence: { spirit, spiritReserved, spiritUnreserved } }) as CalcOutput;
    expect(getDemandedSpirit(calc(165, 165, -93))).toBe(258);
    expect(getDemandedSpirit(calc(165, 90, 75))).toBe(90);
    expect(getDemandedSpirit(calc(165, 258, -93))).toBe(258);
    expect(getDemandedSpirit(calc(0, 0, -30))).toBe(30);
    expect(getDemandedSpirit(undefined, [{ reserved: 30 }, { reserved: 60 }])).toBe(90);
    expect(getDemandedSpirit(null)).toBe(0);
  });
  function fixture(run: (build: ReturnType<typeof createSamplePoe2Build>) => void) {
    const original = getGemsForGame('poe2');
    const definitions: GemDefinition[] = [
      { ...def, id: 'poe2_ghostdance', altIds: ['GhostDancePlayer'], game: 'poe2', tags: ['Persistent'], spiritReservation: 30 },
      { ...def, id: 'poe2_castoncritical', game: 'poe2', tags: ['Meta'], spiritReservation: 100 },
      { ...def, id: 'poe2_heraldofice', game: 'poe2', tags: ['Herald'], spiritReservation: 30 },
      { ...def, id: 'free_aura', game: 'poe2', tags: ['Aura'], spiritReservation: 50 },
      { ...def, id: 'minion', game: 'poe2', tags: ['Persistent', 'Minion'], spiritReservation: 20,
        minionBase: { physicalMin: 1, physicalMax: 2, attacksPerSecond: 1, critChance: 5, critMultiplier: 150 } },
      { ...def, id: 'spirit_support', category: 'support', spiritReservation: 10, requireSkillTypes: ['Minion'] },
      { ...def, id: 'wrong_support', category: 'support', spiritReservation: 99, requireSkillTypes: ['Channel'] },
      { ...def, id: 'disabled_support', category: 'support', spiritReservation: 99, requireSkillTypes: ['Minion'] },
      { ...def, id: 'zero_persistent', tags: ['Persistent', 'Minion'] },
      { ...def, id: 'ordinary_attack', tags: ['Attack'] },
    ];
    setRegisteredGems('poe2', definitions);
    const build = createSamplePoe2Build();
    build.skills = [{ id: 'group', enabled: true, label: '', gems: [
      { ...gem, gemId: 'minion', count: 3.8 },
      ...['spirit_support', 'wrong_support', 'disabled_support'].map(id => ({ ...gem, instanceId: id, gemId: id, enabled: id !== 'disabled_support' })),
    ] }];
    try { run(build); } finally { setRegisteredGems('poe2', original); }
  }

  it('estimates compatible linked support costs and floors minion counts without counting supports as rows', () => fixture(build => {
    expect(buildSpiritSkillRows(build)).toMatchObject([{ reserved: 90, estimatedSpirit: 90, count: 3, supportSpirit: 10 }]);
    build.skills[0]!.enabled = false;
    expect(buildSpiritSkillRows(build)).toMatchObject([{ reserved: 0, estimatedSpirit: 90, active: false }]);
    expect(spiritSkillStatus(buildSpiritSkillRows(build)[0]!, 'en')).toBe('Off (90 Spirit)');
  }));

  it.each(['Weapon 1 Swap', 'Weapon 2 Swap', 'weaponSets'] as const)('detects inactive %s and the opposite main slots', slot => fixture(build => {
    build.activeWeaponSet = 1;
    if (slot === 'weaponSets') build.skills[0]!.weaponSets = [2]; else build.skills[0]!.slot = slot;
    const row = buildSpiritSkillRows(build)[0]!;
    expect(row).toMatchObject({ reserved: 0, activeInWeaponSet: false, inactiveReason: 'inactive_weapon_set' });
    expect(spiritSkillStatus(row, 'en')).toBe('0 Spirit · Set II');
    build.activeWeaponSet = 2;
    expect(buildSpiritSkillRows(build)[0]!.reserved).toBe(90);
    build.skills[0]!.weaponSets = undefined;
    build.skills[0]!.slot = 'Weapon 1';
    expect(buildSpiritSkillRows(build)[0]!.reserved).toBe(0);
    build.skills[0]!.slot = 'Weapon 2';
    expect(buildSpiritSkillRows(build)[0]!.reserved).toBe(0);
  }));

  it('uses engine reservation, count, free-count and inactive reasons before local estimates', () => fixture(build => {
    const entry: SpiritReservationEntry = { groupId: 'group', instanceId: 'test', gemId: 'minion', skillName: def.name,
      enabled: true, activeInWeaponSet: true, baseFlat: 19, count: 11, freeCount: 2, reserved: 93 };
    const calc = { defence: { spiritReservations: [entry] } } as unknown as CalcOutput;
    expect(buildSpiritSkillRows(build, calc)[0]).toMatchObject({ reserved: 93, count: 11, freeCount: 2 });
    for (const inactiveReason of ['inactive_weapon_set', 'weapon_requirement'] as const) {
      Object.assign(entry, { reserved: 0, activeInWeaponSet: false, inactiveReason });
      const row = buildSpiritSkillRows(build, calc)[0]!;
      expect(row).toMatchObject({ reserved: 0, inactiveReason, activeInWeaponSet: false });
      expect(spiritSkillStatus(row, 'en')).toContain(inactiveReason === 'weapon_requirement' ? 'Weapon Req' : 'Set');
    }
    // Engine may account for a skill whose source group looks swapped locally.
    build.skills[0]!.slot = 'Weapon 1 Swap';
    Object.assign(entry, { reserved: 93, activeInWeaponSet: true, inactiveReason: undefined });
    expect(buildSpiritSkillRows(build, calc)[0]!.inactiveReason).toBeUndefined();
  }));

  it('discovers zero-cost item auras, supported persistent skills, meta and herald skills, but excludes ordinary attacks', () => fixture(build => {
    build.skills[0]!.gems = ['free_aura', 'zero_persistent', 'poe2_castoncritical', 'poe2_heraldofice', 'ordinary_attack']
      .map(id => ({ ...gem, instanceId: id, gemId: id, ...(id === 'free_aura' ? { spiritReservationOverride: 0, fromItem: true } : {}) }));
    const rows = buildSpiritSkillRows(build);
    expect(rows.map(row => row.gemId)).toEqual(['free_aura', 'zero_persistent', 'poe2_castoncritical', 'poe2_heraldofice']);
    expect(spiritSkillStatus(rows[0]!, 'zh-CN')).toBe('0 精魂');
    build.game = 'poe1';
    expect(buildSpiritSkillRows(build)).toEqual([]);
  }));

  it('does not fabricate a duplicate 30 Spirit row for a Banner absorbed by Enduring Legacy', () => {
    const original = getGemsForGame('poe2');
    const bannerDef: GemDefinition = {
      ...def,
      id: 'poe2_defiancebanner',
      game: 'poe2',
      name: { en: 'Defiance Banner', zh: '抗争战旗' },
      tags: ['aura', 'banner', 'persistent'],
      skillTypes: ['Aura', 'Banner', 'Persistent', 'HasReservation'],
      spiritReservation: 30,
    };
    const legacyDef: GemDefinition = {
      ...def,
      id: 'poe2_enduringlegacy',
      game: 'poe2',
      name: { en: 'Enduring Legacy', zh: '恒久传承' },
      tags: ['meta', 'persistent'],
      skillTypes: ['Meta', 'Persistent', 'HasReservation'],
      skillData: { enduringLegacyReservationFlatSpirit: 60 },
    };
    setRegisteredGems('poe2', [bannerDef, legacyDef]);
    try {
      const build = createSamplePoe2Build();
      build.activeWeaponSet = 3;
      build.skills = [{
        id: 'sg-banner',
        label: 'Banner',
        enabled: true,
        weaponSets: [3],
        gems: [
          { ...gem, instanceId: 'g-banner', gemId: 'poe2_defiancebanner' },
          { ...gem, instanceId: 'g-legacy', gemId: 'poe2_enduringlegacy' },
        ],
      }];
      const legacyEntry: SpiritReservationEntry = {
        groupId: 'sg-banner',
        instanceId: 'g-legacy',
        gemId: 'poe2_enduringlegacy',
        skillName: legacyDef.name,
        enabled: true,
        activeInWeaponSet: true,
        baseFlat: 60,
        count: 1,
        reserved: 60,
      };
      const calc = { defence: { spirit: 200, spiritReserved: 60, spiritUnreserved: 140, spiritReservations: [legacyEntry] } } as unknown as CalcOutput;
      const rows = buildSpiritSkillRows(build, calc);
      expect(rows.find((r) => r.gemId === 'poe2_enduringlegacy')).toMatchObject({ reserved: 60, activeInWeaponSet: true });
      expect(rows.find((r) => r.gemId === 'poe2_defiancebanner')).toMatchObject({ reserved: 0, estimatedSpirit: 0, activeInWeaponSet: true });
      expect(rows.reduce((sum, r) => sum + r.reserved, 0)).toBe(60);

      // Pre-calc fallback also reports 60 on Enduring Legacy and 0 on the absorbed Banner
      const preCalcRows = buildSpiritSkillRows(build);
      expect(preCalcRows.reduce((sum, r) => sum + r.reserved, 0)).toBe(60);

      // Saved enableGlobal1=false on Banner or Legacy keeps pre-calc estimate aligned with engine (60 per Banner)
      build.skills[0]!.gems = [
        { ...gem, instanceId: 'g-banner-1', gemId: 'poe2_defiancebanner', enableGlobal1: false },
        { ...gem, instanceId: 'g-banner-2', gemId: 'poe2_defiancebanner' },
        { ...gem, instanceId: 'g-legacy-1', gemId: 'poe2_enduringlegacy', enableGlobal1: false },
        { ...gem, instanceId: 'g-legacy-2', gemId: 'poe2_enduringlegacy' },
      ];
      const dupAndFlagRows = buildSpiritSkillRows(build);
      expect(dupAndFlagRows.find((r) => r.instanceId === 'g-legacy-1')?.reserved).toBe(120);
      expect(dupAndFlagRows.find((r) => r.instanceId === 'g-legacy-2')?.reserved).toBe(0);
      expect(dupAndFlagRows.reduce((sum, r) => sum + r.reserved, 0)).toBe(120);
    } finally {
      setRegisteredGems('poe2', original);
    }
  });

  it('discovers official gem aliases retained under legacy catalog ids', () => fixture(build => {
    build.skills[0]!.gems = [{ ...gem, gemId: 'GhostDancePlayer' }];
    expect(buildSpiritSkillRows(build)).toMatchObject([{ gemId: 'GhostDancePlayer', reserved: 30 }]);
  }));

  it.each(['poe2_castoncritical', 'poe2_ghostdance', 'poe2_heraldofice'])('toggles %s independently and re-enables its group', gemId => fixture(build => {
    build.skills[0]!.gems.unshift({ ...gem, instanceId: 'generic', gemId, enabled: false });
    build.skills[0]!.enabled = false;
    const on = applyGenericSpiritSkillToggle(build, 'group', 'generic', true);
    expect(on.skills[0]!.enabled).toBe(true);
    expect(on.skills[0]!.gems[0]!.enabled).toBe(true);
    const off = applyGenericSpiritSkillToggle(on, 'group', 'generic', false);
    expect(off.skills[0]!.gems[0]!.enabled).toBe(false);
    expect(off.skills[0]!.gems[1]).toBe(build.skills[0]!.gems[1]);
    expect(build.skills[0]!.gems[0]!.enabled).toBe(false);
  }));

  it.each(['trinity', 'fallingthunder', 'chargedstaff'] as const)('preserves %s defaults and charge behavior', key => fixture(build => {
    build.skills[0]!.gems = [{ ...gem, gemId: `poe2_${key}`, enabled: false }];
    for (const enabled of [true, false]) expect(applyGenericSpiritSkillToggle(build, 'group', 'test', enabled))
      .toEqual(applySpiritBuffToggle(build, key, enabled));
    expect(applyGenericSpiritSkillToggle(build, 'group', 'missing', true)).toBe(build);
  }));
});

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

describe('skill part labels', () => {
  function activeSkills(game: 'poe1' | 'poe2') {
    const original = getGemsForGame(game);
    try {
      const file = new URL(`../../public/data/${game}-gems.json`, import.meta.url);
      const payload: CompactGemsPayload = JSON.parse(readFileSync(file, 'utf8'));
      const skills = new Set(registerGemsData(game, payload));
      // Pre-1.0 trees replace some skills with different parts under the same ID.
      if (payload.pre1Gems?.length) {
        for (const skill of getGemsForGame(game, '0_4')) skills.add(skill);
      }
      return [...skills].filter(skill => skill.category === 'active' && (skill.parts?.length ?? 0) > 1);
    } finally {
      setRegisteredGems(game, original);
    }
  }

  const poe1 = activeSkills('poe1');
  const poe2 = activeSkills('poe2');

  it.each([
    ['poe2_shockwavetotem', ['Slam', 'Jagged Ground Eruption'], ['猛击', '锯齿地面喷发'], ['猛擊', '鋸齒地面噴發']],
    ['poe2_fallingthunder', ['Melee Slam', 'Projectiles (Power Charges)'], ['近战敲击', '闪电投射物 (吃暴击球)'], ['近戰敲擊', '閃電投射物 (吃暴擊球)']],
    ['poe2_cracklingpalm', ['Crackling Palm', 'Bolt'], ['霹雳掌', '闪电箭'], ['閃光掌', '雷彈']],
  ] as const)('localizes all parts of %s in order', (id, en, cn, tw) => {
    const skill = poe2.find(candidate => candidate.id === id)!;
    const labels = (locale: 'en' | 'zh-CN' | 'zh-TW') => skill.parts!.map(part => localizeSkillPartLabel(skill, part, locale));
    expect(labels('en')).toEqual(en);
    expect(labels('zh-CN')).toEqual(cn);
    expect(labels('zh-TW')).toEqual(tw);
  });

  it.each([{ game: 'poe1', skills: poe1 }, { game: 'poe2', skills: poe2 }])(
    'translates every $game part without merging distinct choices', ({ skills }) => {
      expect(skills.length).toBeGreaterThan(0);
      for (const skill of skills) {
        const parts = skill.parts!;
        if (skill.id !== 'poe2_fallingthunder') {
          expect(parts.map(part => localizeSkillPartLabel(skill, part, 'en')), skill.id).toEqual(parts.map(part => part.name));
        }
        for (const locale of ['zh-CN', 'zh-TW'] as const) {
          const seen = new Map<string, string>();
          for (const part of parts) {
            const context = [skill.id, part.name, locale].join(' / ');
            const label = localizeSkillPartLabel(skill, part, locale).trim();
            expect(label, context).toMatch(/[\u3400-\u9fff]/);
            expect(label.replace(/\b(?:I|II|III|IV|V|VI|DPS)\b/g, ''), context).not.toMatch(/[A-Za-z]{2,}/);
            if (seen.has(label)) expect(seen.get(label), context).toBe(part.name);
            seen.set(label, part.name);
          }
        }
      }
    },
  );

  it.each([
    ['Stage 2', '第 2 阶段', '第 2 階段'],
    ['3 Stages', '3 层', '3 層'],
    ['Maximum Stages', '最大层数', '最大層數'],
    ['Release at 6 Stages', '6 层时释放', '6 層時釋放'],
    ['4 Pulses', '4 次脉冲', '4 次脈衝'],
    ['3 Seals', '3 个封印', '3 個封印'],
    ['0 Blades', '0 把刀刃', '0 把刀刃'],
    ['7 Arrows', '7 支箭矢', '7 支箭矢'],
    ['First Form, 1 Projectile', '第一形态，1 个投射物', '第一型態，1 個投射物'],
    ['Explosion (12 Projectiles)', '爆炸（12 个投射物）', '爆炸（12 個投射物）'],
    ['Autopulse (Frozen & Shocked)', '自动脉冲（冰冻且感电）', '自動脈衝（冰凍且感電）'],
    ['Explosion (Custom)', 'Explosion (Custom)', 'Explosion (Custom)'],
  ])('formats %s', (name, cn, tw) => {
    const part = { index: 1, name };
    expect(localizeSkillPartLabel(def, part, 'en')).toBe(name);
    expect(localizeSkillPartLabel(def, part, 'zh-CN')).toBe(cn);
    expect(localizeSkillPartLabel(def, part, 'zh-TW')).toBe(tw);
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

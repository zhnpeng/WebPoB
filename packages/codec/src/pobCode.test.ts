import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  applyEnemyHitFieldEdit,
  buildEnemyHitConfigPatchFromPreset,
  clearEnemyHitPresetOnEnemyTypeChange,
  ENEMY_HIT_RAW_INPUT_KEYS,
  findBossSkillPreset,
  POE2_PLANNER_MAX_META_LENGTH,
  POE2_PLANNER_MAX_SLOT_TEXT_LENGTH,
  POE2_PLANNER_MAX_TEXT_LENGTH,
  POE2_SQUIRE_SLOTS,
  type Build,
  type GameId,
  type TreeSpec,
} from '@webpob/core';
import {
  createDefaultConfig,
  createSamplePoe1Build,
  createSamplePoe2Build,
  resolveDefaultEnemyDefences,
  getTreeForGame,
  hydrateCompactTree,
  registerGemsData,
  registerTreeData,
} from '@webpob/data';
import {
  buildToPobXml, decodePobCodeToXml, encodeBuildToPobCode, importBuildFromCode, parseCharacterJsonToBuild,
  parseWeGamePoe2Build, xmlToBuild,
} from './index.js';

describe('typed configuration input validation', () => {
  it('keeps finite PoE 1 defaults and ignores PoE 2 controls', () => {
    const { config } = xmlToBuild(`<PathOfBuilding><Build className="Witch"/><Config>
      <Input name="enemyLevel" number="bad"/>
      <Input name="enemyFireResist" number="Infinity"/>
      <Input name="powerCharges" number="NaN"/>
      <Input name="conditionShockEffect" number="bad"/>
      <Input name="overrideFortification" number="bad"/>
      <Input name="guardAmount" number="4321"/>
      <Input name="multiplierGlory" number="15"/>
      <Input name="conditionEnemyHasDecay" boolean="true"/>
    </Config></PathOfBuilding>`);
    for (const value of [config.enemyLevel, config.enemyFireResist, config.powerCharges, config.shockValue])
      expect(Number.isFinite(value)).toBe(true);
    expect(config.fortificationStacks).toBeUndefined();
    expect(config.guardAmount).toBeUndefined();
    expect(config.glory).toBeUndefined();
    expect(config.conditionEnemyAlwaysDecayed).toBeUndefined();
  });

  it('retains valid PoE 2 controls without importing PoE 1 pantheons or fortification', () => {
    const { config } = xmlToBuild(`<PathOfBuilding2><Build className="Witch"/><Config>
      <Input name="guardAmount" number="4321"/>
      <Input name="multiplierGlory" number="15"/>
      <Input name="multiplierGlory" number="bad"/>
      <Input name="buffFortification" boolean="true"/>
      <Input name="pantheonMajorGod" string="Lunaris"/>
    </Config></PathOfBuilding2>`);
    expect(config.guardAmount).toBe(4321);
    expect(config.glory).toBe(15);
    expect(config.fortified).toBeUndefined();
    expect(config.pantheonMajor).toBeUndefined();
  });
});

describe('PoE 1 Eldritch item XML and share codes', () => {
  it.each([
    ['Searing Exarch Item', 'Eater of Worlds Item'],
    ['炙阳物品', '灭界物品'],
    ['炽阳物品', '灭界物品'],
    ['熾陽物品', '滅界物品'],
  ])('canonicalizes %s and %s without turning headers into explicit mods', (exarch, eater) => {
    const cold = 'While a Pinnacle Atlas Boss is in your Presence, +3% to maximum Cold Resistance';
    const suppression = '+5% chance to Suppress Spell Damage';
    const build = xmlToBuild(`<PathOfBuilding>
      <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None"/>
      <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Frost Grip
Titan Gauntlets
Implicits: 2
{exarch}${cold}
{eater}${suppression}
${exarch}
${eater}
      </Item><ItemSet id="1"><Slot name="Gloves" itemId="1"/></ItemSet></Items>
    </PathOfBuilding>`);
    const gloves = (b: Build) => b.items[b.equipped.Gloves!]!;
    const expected = {
      searingExarch: true, eaterOfWorlds: true, implicits: [cold, suppression], explicits: [],
      modLines: [
        { bucket: 'implicit', eldritch: 'exarch', line: cold },
        { bucket: 'implicit', eldritch: 'eater', line: suppression },
      ],
    };
    expect(gloves(build)).toMatchObject(expected);
    const code = encodeBuildToPobCode(build);
    const xml = decodePobCodeToXml(code);
    expect(xml).toContain(`Implicits: 2\n{exarch}${cold}\n{eater}${suppression}\nSearing Exarch Item\nEater of Worlds Item`);
    expect(gloves(importBuildFromCode(code).build)).toMatchObject(expected);

    // Untagged imports must retain both headers even without raw text or polarity hints.
    const untagged = xmlToBuild(xml.replace('{exarch}', '').replace('{eater}', ''));
    delete gloves(untagged).rawText;
    expect(buildToPobXml(untagged)).toContain('Searing Exarch Item\nEater of Worlds Item');
  });
});

describe('Ally counts and party buffs', () => {
  beforeAll(() => {
    for (const game of ['poe1', 'poe2'] as const) {
      registerGemsData(game, JSON.parse(readFileSync(
        new URL(`../../../apps/web/public/data/${game}-gems.json`, import.meta.url), 'utf8')));
    }
  });

  it.each(['poe1', 'poe2'] as const)('distinguishes an explicit one from a default %s socketed gem count', game => {
    const build = game === 'poe1' ? createSamplePoe1Build() : createSamplePoe2Build();
    const gemId = game === 'poe1' ? 'poe1_raisezombie' : 'poe2_skeletalarsonist';
    const gem = { gemId, instanceId: 'ally', enabled: true, level: 20, quality: 0, count: 1 };
    build.skills = [{ id: 'army', enabled: true, label: 'Army', gems: [gem] }];
    build.mainSkillGroupId = 'army';
    const xml = buildToPobXml(build);
    expect(xml).toContain('groupCount="1"');
    expect(xml).toMatch(/<Gem [^>]* count="1"/);
    const read = (text: string) => xmlToBuild(text).skills[0]!.gems[0]!.count;
    expect(read(xml)).toBe(1);
    const upstream = xml.replace(' groupCount="1"', '');
    expect(read(upstream)).toBeUndefined();
    expect(read(upstream.replace('<Gem ', '<Gem fromItem="true" '))).toBe(1);
    expect(read(upstream.replace('<Skill ', '<Skill source="Item:1:Grant" '))).toBe(1);
    expect(read(xml.replace('groupCount="1"', 'groupCount="4"').replace('<Gem ', '<Gem fromItem="true" '))).toBe(4);
    gem.count = 4;
    build.skills[0]!.gems.push({ ...gem, instanceId: 'second', count: 1,
      gemId: game === 'poe1' ? 'poe1_summonskeletons' : 'poe2_skeletalwarrior' });
    const restored = importBuildFromCode(encodeBuildToPobCode(build)).build;
    expect(restored.skills[0]!.gems.map(g => g.count)).toEqual([4, 1]);
  });

  it.each(['poe1', 'poe2'] as const)('retains flat %s party tags and aura flags without repeated scaling', game => {
    const build = game === 'poe1' ? createSamplePoe1Build() : createSamplePoe2Build();
    const xml = buildToPobXml(build).replace('  <Notes>', `  <Party destination="All">
      <ImportedBuffs name="Aura">
        Haste
        150
        10|Haste|Speed|INC|1|2|-
      </ImportedBuffs>
    </Party>
    <Notes>`);
    const original = xmlToBuild(xml);
    expect(original.config.importedPartyMods).toMatchObject([
      { name: 'AffectedByHaste', value: true }, { name: 'Speed', value: 15 },
    ]);
    original.config.importedPartyMods!.push({
      name: 'DamageTaken', type: 'INC', value: 10, target: 'enemy', flags: 3, keywordFlags: 4,
      source: 'Party (Curse): A & B <test>',
      tags: [{ type: 'Condition', var: 'Frozen', neg: true }, { type: 'Multiplier', var: 'NearbyAlly', limit: 5, base: 1 },
        { type: 'PerStat', stat: 'Str', div: 10, limit: 20 }, { type: 'SkillType', skillType: 'Attack', neg: true }],
    });
    const roundTrip = (input: Build) => importBuildFromCode(encodeBuildToPobCode(input)).build;
    expect(roundTrip(roundTrip(original)).config.importedPartyMods).toEqual(original.config.importedPartyMods);
  });
});

describe('Incoming hit simulation config', () => {
  function importHit(inputs: string) {
    return xmlToBuild(`<PathOfBuilding><Build className="Witch"/>
      <Config activeConfigSet="2">
        <ConfigSet id="1"><Input name="enemyFirePen" number="99"/></ConfigSet>
        <ConfigSet id="2">${inputs}</ConfigSet>
      </Config></PathOfBuilding>`);
  }

  it('removes v0.9.87 Uber Maven penetration while preserving all three damage components', () => {
    const build = importHit(`
      <Input name="bossSkillPreset" string="uber_maven_memory_game"/>
      <Input name="enemyIsBoss" string="Uber"/>
      <Input name="enemyFireDamage" number="34000"/>
      <Input name="enemyColdDamage" number="34000"/>
      <Input name="enemyLightningDamage" number="34000"/>
      <Input name="enemyFirePen" number="15"/>
      <Input name="enemyColdPen" number="15"/>
      <Input name="enemyLightningPen" number="15"/>`);
    expect(build.config.rawInputs).toMatchObject({
      bossSkillPreset: 'uber_maven_memory_game',
      enemyFireDamage: 34000, enemyColdDamage: 34000, enemyLightningDamage: 34000,
    });
    const xml = buildToPobXml(build);
    for (const key of ['enemyFirePen', 'enemyColdPen', 'enemyLightningPen']) {
      expect(build.config.rawInputs).not.toHaveProperty(key);
      expect(xml).not.toContain(key);
    }
  });

  it('round-trips Desktop Uber Maven without turning placeholders into hit inputs', () => {
    const build = importHit(`
      <Input name="presetBossSkills" string="Maven Memory Game"/>
      <Placeholder name="enemyFirePen" number="15"/>
      <Placeholder name="enemyColdDamage" number="200"/>
      <Input name="enemyIsBoss" string="Uber"/>`);
    const xml = buildToPobXml(build);
    expect(xml).toContain('<Input name="presetBossSkills" string="Maven Memory Game"');
    expect(xml).not.toMatch(/<Input name="enemy(?:Physical|Fire|Cold|Lightning|Chaos)(?:Damage|Pen|Overwhelm)"/);
    for (const { config } of [build, xmlToBuild(xml)]) {
      expect(config).toMatchObject({
        enemyLevel: 85, enemyIsBoss: 'Pinnacle',
        rawInputs: { presetBossSkills: 'Maven Memory Game', enemyIsBoss: 'Uber', __enemyIsUber: true },
      });
      for (const key of ENEMY_HIT_RAW_INPUT_KEYS) expect(config.rawInputs).not.toHaveProperty(key);
    }
  });

  it.each([
    ['Pinnacle', 'Pinnacle', 'Atziri Flameblast'],
    ['Uber', 'Pinnacle', 'Atziri Flameblast'],
    ['Boss', 'Guardian', 'Shaper Ball'],
    ['None', 'None', 'Shaper Ball'],
  ] as const)('keeps the Desktop %s tier independent of the skill', (tier, enemyIsBoss, skill) => {
    const tierInput = `<Input name="enemyIsBoss" string="${tier}"/>`;
    const build = importHit(`${tierInput}<Input name="presetBossSkills" string="${skill}"/>`);
    const xml = buildToPobXml(build);
    expect(xml).toContain(`name="enemyIsBoss" string="${tier}"`);
    expect(xml).toContain(`name="presetBossSkills" string="${skill}"`);
    for (const { config } of [build, xmlToBuild(xml)]) {
      expect(config.enemyIsBoss).toBe(enemyIsBoss);
      expect(config.enemyLevel).toBe(importHit(tierInput).config.enemyLevel);
      expect(config.rawInputs?.bossSkillPreset).toBeUndefined();
    }
  });

  it.each([
    ['Exarch Ball', 'enemyFireDamage', 15],
    ['Shaper Ball', 'enemyColdDamage', 12345],
    ['Shaper Ball', 'enemyColdPen', 0],
    ['Maven Memory Game', 'enemyFirePen', 15],
    ['Shaper Ball', 'enemyPhysicalOverwhelm', 7],
  ] as const)('keeps Desktop %s and only its explicit %s override through share codes', (skill, key, value) => {
    const build = importHit(`
      <Input name="enemyIsBoss" string="Uber"/>
      <Input name="${key}" number="${value}"/>
      <Input name="presetBossSkills" string="${skill}"/>`);
    for (const { config } of [build, importBuildFromCode(encodeBuildToPobCode(build)).build]) {
      expect(config.rawInputs).toMatchObject({
        presetBossSkills: skill, enemyIsBoss: 'Uber', __enemyIsUber: true, [key]: value,
      });
      expect(ENEMY_HIT_RAW_INPUT_KEYS.filter(k => config.rawInputs?.[k] !== undefined)).toEqual([key]);
    }
  });

  it('keeps numeric text overrides and explicit levels when importing Desktop hits', () => {
    const build = importHit(`
      <Input name="presetBossSkills" string="Maven Memory Game"/>
      <Input name="enemyIsBoss" string="Uber"/>
      <Input name="enemyLevel" number="82"/>
      <Input name="enemyFirePen" string="15"/>`);
    expect(build.config).toMatchObject({
      enemyLevel: 82, rawInputs: { presetBossSkills: 'Maven Memory Game', enemyFirePen: '15' },
    });
  });

  it('aligns PoE 1 Desktop enemyLevel defaults, 0-input fallback, and 85 cap across import and export', () => {
    const importLv100 = (inputs: string) => xmlToBuild(`
      <PathOfBuilding>
        <Build level="100" targetVersion="3_0" className="Marauder" ascendClassName="Juggernaut" mainSocketGroup="1"/>
        <Tree activeSpec="1"><Spec treeVersion="3_30" classId="1" ascendClassId="1" nodes="47175"/></Tree>
        <Skills activeSkillSet="1"><SkillSet id="1"/></Skills>
        <Items activeItemSet="1"><ItemSet id="1"/></Items>
        <Config activeConfigSet="1"><ConfigSet id="1">${inputs}</ConfigSet></Config>
      </PathOfBuilding>`);

    for (const tier of ['Boss', 'None'] as const) {
      const build = importLv100(`<Input name="enemyIsBoss" string="${tier}"/><Input name="presetBossSkills" string="Shaper Ball"/>`);
      expect(build.config.enemyLevel).toBe(85);
      const exported = buildToPobXml(build);
      expect(exported).toContain('<Input name="enemyLevel" number="85" />');
      expect(xmlToBuild(exported).config.enemyLevel).toBe(85);
    }

    const pinnacle = importLv100(`<Input name="enemyIsBoss" string="Pinnacle"/><Input name="presetBossSkills" string="Shaper Ball"/>`);
    expect(pinnacle.config.enemyLevel).toBe(84);
    expect(buildToPobXml(pinnacle)).toContain('<Input name="enemyLevel" number="84" />');

    const overMax = importLv100(`<Input name="enemyIsBoss" string="Uber"/><Input name="enemyLevel" number="100"/><Input name="presetBossSkills" string="Shaper Ball"/>`);
    expect(overMax.config.enemyLevel).toBe(85);
    expect(buildToPobXml(overMax)).toContain('<Input name="enemyLevel" number="85" />');

    const zeroInput = importLv100(`<Input name="enemyIsBoss" string="Uber"/><Input name="enemyLevel" number="0"/><Input name="presetBossSkills" string="Shaper Ball"/>`);
    expect(zeroInput.config.enemyLevel).toBe(85);
    expect(zeroInput.config.rawInputs).not.toHaveProperty('enemyLevel');
    expect(buildToPobXml(zeroInput)).toContain('<Input name="enemyLevel" number="85" />');
  });

  it('omits the Desktop None sentinel on export', () => {
    expect(buildToPobXml(importHit('<Input name="presetBossSkills" string="None"/>'))).not.toContain('presetBossSkills');
  });

  it('does not reactivate a reset Desktop preset through a share code', () => {
    const build = importHit('<Input name="presetBossSkills" string="Shaper Ball"/>');
    Object.assign(build.config, buildEnemyHitConfigPatchFromPreset(build.config.rawInputs, null));
    const restored = importBuildFromCode(encodeBuildToPobCode(build)).build;
    expect(restored.config.rawInputs?.bossSkillPreset).toBeUndefined();
    expect(restored.config.rawInputs?.enemyColdPen).toBeUndefined();
  });

  it('keeps manual penetration with no preset or a custom WebPoB hit overriding a Desktop preset', () => {
    for (const inputs of ['', '<Input name="bossSkillPreset" string="custom"/><Input name="presetBossSkills" string="Shaper Ball"/>']) {
      const build = importHit(`${inputs}<Input name="enemyFirePen" number="15"/>`);
      expect(build.config.rawInputs).not.toHaveProperty('presetBossSkills');
      const restored = importBuildFromCode(encodeBuildToPobCode(build)).build;
      expect(restored.config.rawInputs?.enemyFirePen).toBe(15);
      expect(restored.config.rawInputs?.bossSkillPreset).toBe(inputs ? 'custom' : undefined);
      expect(restored.config.rawInputs).not.toHaveProperty('enemyColdDamage');
      expect(restored.config.rawInputs).not.toHaveProperty('presetBossSkills');
    }
  });

  it('serializes PoE 1 Guardian enemyIsBoss as Desktop-compatible Boss after UI tier changes', () => {
    const build = importHit('<Input name="enemyIsBoss" string="Uber"/><Input name="presetBossSkills" string="Shaper Ball"/>');
    build.config = {
      ...build.config,
      enemyIsBoss: 'Guardian',
      rawInputs: clearEnemyHitPresetOnEnemyTypeChange('poe1', build.config.rawInputs),
    };
    const xml = buildToPobXml(build);
    expect(xml).toContain('<Input name="enemyIsBoss" string="Boss" />');
    expect(xml).not.toContain('string="Guardian"');
  });

  it('encodes mapped native PoE 1 presets with Desktop presetBossSkills and pre-conversion Physical inputs while preserving lossless WebPoB round-trips', () => {
    const mavenBuild = createSamplePoe1Build();
    Object.assign(
      mavenBuild.config,
      buildEnemyHitConfigPatchFromPreset(undefined, findBossSkillPreset('poe1', 'uber_maven_memory_game')!, mavenBuild.config),
    );
    const mavenXml = buildToPobXml(mavenBuild);
    expect(mavenXml).toContain('<Input name="presetBossSkills" string="Maven Memory Game" />');
    expect(mavenXml).toContain('<Input name="enemyIsBoss" string="Uber" />');
    expect(mavenXml).toContain('<Input name="enemyPhysicalDamage" number="30615" />');
    expect(mavenXml).toContain('<Input name="enemyFireDamage" number="0" />');
    const restoredMaven = xmlToBuild(mavenXml);
    expect(restoredMaven.config.rawInputs).toMatchObject({
      bossSkillPreset: 'uber_maven_memory_game',
      enemyPhysicalDamage: 0,
      enemyFireDamage: 40820,
      enemyColdDamage: 40820,
      enemyLightningDamage: 40820,
      enemyChaosDamage: 0,
    });
    expect(restoredMaven.config.rawInputs).not.toHaveProperty('presetBossSkills');

    const atziriBuild = createSamplePoe1Build();
    Object.assign(
      atziriBuild.config,
      buildEnemyHitConfigPatchFromPreset(undefined, findBossSkillPreset('poe1', 'uber_atziri_flameblast')!, atziriBuild.config),
    );
    const atziriXml = buildToPobXml(atziriBuild);
    expect(atziriXml).toContain('<Input name="presetBossSkills" string="Atziri Flameblast" />');
    expect(atziriXml).toContain('<Input name="enemyIsBoss" string="Uber" />');
    expect(atziriXml).toContain('<Input name="enemyFireDamage" number="24430" />');
    const restoredAtziri = xmlToBuild(atziriXml);
    expect(restoredAtziri.config.enemyIsBoss).toBe('Guardian');
    expect(restoredAtziri.config.rawInputs).toMatchObject({
      bossSkillPreset: 'uber_atziri_flameblast',
      enemyIsBoss: 'Uber',
      __enemyIsUber: true,
      enemyFireDamage: 24430,
      enemyFirePen: 10,
    });

    const stormCallBuild = createSamplePoe1Build();
    Object.assign(
      stormCallBuild.config,
      buildEnemyHitConfigPatchFromPreset(undefined, findBossSkillPreset('poe1', 'uber_atziri_storm_call')!, stormCallBuild.config),
    );
    const stormCallXml = buildToPobXml(stormCallBuild);
    expect(stormCallXml).toContain('<Input name="enemyIsBoss" string="Uber" />');
    expect(stormCallXml).toContain('<Input name="enemyFirePen" number="0" />');
    expect(stormCallXml).toContain('<Input name="enemyColdPen" number="0" />');
    expect(stormCallXml).toContain('<Input name="enemyLightningPen" number="0" />');
    const restoredStormCall = xmlToBuild(stormCallXml);
    expect(restoredStormCall.config.enemyIsBoss).toBe('Guardian');
    expect(restoredStormCall.config.rawInputs).toMatchObject({
      bossSkillPreset: 'uber_atziri_storm_call',
      enemyIsBoss: 'Uber',
      __enemyIsUber: true,
      enemyLightningDamage: 11800,
    });
    expect(restoredStormCall.config.rawInputs).not.toHaveProperty('enemyLightningPen');

    // R7-P2-1: Editing any hit/penetration field on either Guardian-tier Uber Atziri preset exports Desktop "Boss"
    // (never "Uber"), keeping 0% unset penetration while preserving _prePreset* state for Reset.
    for (const [presetId, clearKey] of [
      ['uber_atziri_flameblast', 'enemyFirePen'],
      ['uber_atziri_storm_call', 'enemyLightningPen'],
    ] as const) {
      const customAtziri = createSamplePoe1Build();
      customAtziri.config.enemyLevel = 85;
      customAtziri.config.enemyIsBoss = 'Pinnacle';
      customAtziri.config.rawInputs = { enemyIsBoss: 'Uber', __enemyIsUber: true };
      Object.assign(
        customAtziri.config,
        buildEnemyHitConfigPatchFromPreset(
          customAtziri.config.rawInputs,
          findBossSkillPreset('poe1', presetId)!,
          { enemyLevel: customAtziri.config.enemyLevel, enemyIsBoss: customAtziri.config.enemyIsBoss },
        ),
      );
      customAtziri.config.rawInputs = applyEnemyHitFieldEdit(customAtziri.config.rawInputs ?? {}, clearKey, '', {
        game: 'poe1',
        effectiveEnemyLevel: customAtziri.config.enemyLevel,
      });
      expect(customAtziri.config.enemyIsBoss).toBe('Guardian');
      expect(customAtziri.config.rawInputs).not.toHaveProperty('bossSkillPreset');
      expect(customAtziri.config.rawInputs).not.toHaveProperty(clearKey);
      const customXml = buildToPobXml(customAtziri);
      expect(customXml).toContain('<Input name="enemyIsBoss" string="Boss" />');
      expect(customXml).not.toContain('string="Uber"');
      expect(customXml).not.toContain('presetBossSkills');
      expect(customXml).not.toContain('bossSkillPreset');
      const restoredCustom = xmlToBuild(customXml);
      expect(restoredCustom.config.enemyIsBoss).toBe('Guardian');
      expect(restoredCustom.config.rawInputs?.__enemyIsUber).toBeUndefined();
      expect(restoredCustom.config.rawInputs).not.toHaveProperty(clearKey);
      const resetAfterEdit = buildEnemyHitConfigPatchFromPreset(customAtziri.config.rawInputs, null);
      expect(resetAfterEdit).toEqual({
        enemyLevel: 85,
        enemyIsBoss: 'Pinnacle',
        rawInputs: { enemyIsBoss: 'Uber', __enemyIsUber: true },
      });
    }

    // R8-P2-1: Direct Build serialization of all 7 saved v0.9.88 presets (without prior xmlToBuild)
    // reconciles obsolete preset penetrations identically to the XML-import control while preserving
    // legacy hit values, damage rolls, reset snapshots, and genuine custom/Desktop overrides.
    const legacySavedV0988Presets = [
      {
        id: 'atziri_flameblast',
        tier: 'Guardian' as const,
        level: 80,
        raw: { bossSkillPreset: 'atziri_flameblast', enemyDamageType: 'Spell', enemyFireDamage: 13572, enemyFirePen: 10 },
      },
      {
        id: 'uber_atziri_flameblast',
        tier: 'Guardian' as const,
        level: 83,
        raw: {
          bossSkillPreset: 'uber_atziri_flameblast',
          enemyIsBoss: 'Uber',
          __enemyIsUber: true,
          enemyDamageType: 'Spell',
          enemyFireDamage: 24430,
          enemyFirePen: 20,
        },
      },
      {
        id: 'uber_exarch_ball',
        tier: 'Pinnacle' as const,
        level: 85,
        raw: {
          bossSkillPreset: 'uber_exarch_ball',
          enemyIsBoss: 'Uber',
          __enemyIsUber: true,
          enemyDamageType: 'Spell',
          enemyFireDamage: 17280,
          enemyFirePen: 10,
        },
      },
      {
        id: 'eater_beam',
        tier: 'Pinnacle' as const,
        level: 84,
        raw: { bossSkillPreset: 'eater_beam', enemyDamageType: 'Spell', enemyLightningDamage: 14200, enemyLightningPen: 20 },
      },
      {
        id: 'uber_eater_beam',
        tier: 'Pinnacle' as const,
        level: 85,
        raw: {
          bossSkillPreset: 'uber_eater_beam',
          enemyIsBoss: 'Uber',
          __enemyIsUber: true,
          enemyDamageType: 'Spell',
          enemyLightningDamage: 22720,
          enemyLightningPen: 30,
        },
      },
      {
        id: 'maven_fireball',
        tier: 'Pinnacle' as const,
        level: 84,
        raw: { bossSkillPreset: 'maven_fireball', enemyDamageType: 'SpellProjectile', enemyFireDamage: 11400, enemyFirePen: 15 },
      },
      {
        id: 'uber_maven_memory_game',
        tier: 'Pinnacle' as const,
        level: 85,
        raw: {
          bossSkillPreset: 'uber_maven_memory_game',
          enemyIsBoss: 'Uber',
          __enemyIsUber: true,
          enemyDamageType: 'Spell',
          enemyHitRollMode: 'Max',
          _prePresetEnemyLevel: 85,
          _prePresetEnemyIsBoss: 'Pinnacle',
          _prePresetRawEnemyIsBoss: 'Uber',
          enemyPhysicalDamage: 0,
          enemyFireDamage: 34000,
          enemyColdDamage: 34000,
          enemyLightningDamage: 34000,
          enemyChaosDamage: 0,
          enemyFirePen: 15,
          enemyColdPen: 15,
          enemyLightningPen: 15,
        },
      },
    ] as const;

    for (const saved of legacySavedV0988Presets) {
      const savedDraft = createSamplePoe1Build();
      savedDraft.config.enemyIsBoss = saved.tier;
      savedDraft.config.enemyLevel = saved.level;
      savedDraft.config.rawInputs = {
        enemyPhysicalDamage: 0,
        enemyFireDamage: 0,
        enemyColdDamage: 0,
        enemyLightningDamage: 0,
        enemyChaosDamage: 0,
        ...saved.raw,
      };
      const firstExportXml = buildToPobXml(savedDraft);
      const xmlImportControl = xmlToBuild(firstExportXml);
      const secondExportXml = buildToPobXml(xmlImportControl);
      expect(firstExportXml, saved.id).toBe(secondExportXml);
    }

    // Legacy v0.9.90 reference-profile presets with formerly fabricated penetration/overwhelm reconcile cleanly on export & reimport
    for (const [presetId, stalePen] of [
      ['exarch_incineration', { enemyFirePen: 15 }],
      ['uber_sirus_die_beam', { enemyFirePen: 10, enemyColdPen: 10, enemyLightningPen: 10 }],
      ['uber_eater_hunger_slam', { enemyPhysicalOverwhelm: 15 }],
      ['uber_elder_slam', { enemyPhysicalOverwhelm: 15 }],
    ] as const) {
      const legacyRef = createSamplePoe1Build();
      const preset = findBossSkillPreset('poe1', presetId)!;
      Object.assign(legacyRef.config, buildEnemyHitConfigPatchFromPreset(undefined, preset, legacyRef.config));
      legacyRef.config.rawInputs = { ...legacyRef.config.rawInputs, ...stalePen };
      const exportedXml = buildToPobXml(legacyRef);
      expect(exportedXml, presetId).not.toContain('enemyPhysicalOverwhelm');
      expect(exportedXml, presetId).toContain('<Input name="enemyFirePen" number="0" />');
      expect(exportedXml, presetId).toContain('<Input name="enemyColdPen" number="0" />');
      expect(exportedXml, presetId).toContain('<Input name="enemyLightningPen" number="0" />');
      const reimported = xmlToBuild(exportedXml);
      expect(reimported.config.rawInputs?.bossSkillPreset, presetId).toBe(presetId);
      for (const key of ['enemyPhysicalOverwhelm', 'enemyFirePen', 'enemyColdPen', 'enemyLightningPen', 'enemyChaosPen'] as const) {
        expect(reimported.config.rawInputs, `${presetId} ${key}`).not.toHaveProperty(key);
      }
    }

    for (const [presetId, stalePen] of [
      ['poe2_arbiter_flame_corridor', { enemyFirePen: 15 }],
      ['poe2_uber_arbiter_flame_corridor', { enemyFirePen: 25 }],
      ['poe2_uber_xesht_hand_slam', { enemyPhysicalOverwhelm: 15 }],
      ['poe2_zarokh_temporal_burst', { enemyLightningPen: 15 }],
      ['poe2_olroth_runic_cleave', { enemyColdPen: 15 }],
    ] as const) {
      const legacyPoe2 = createSamplePoe1Build();
      legacyPoe2.game = 'poe2';
      legacyPoe2.tree.treeVersion = '1_0';
      const preset = findBossSkillPreset('poe2', presetId)!;
      Object.assign(legacyPoe2.config, buildEnemyHitConfigPatchFromPreset(undefined, preset, legacyPoe2.config));
      legacyPoe2.config.rawInputs = { ...legacyPoe2.config.rawInputs, ...stalePen };
      const exportedXml = buildToPobXml(legacyPoe2);
      // Desktop PoB 2 applies 3% Pinnacle / 8% Uber default penetration unless explicit 0 inputs are emitted
      expect(exportedXml, presetId).not.toContain('enemyPhysicalOverwhelm');
      expect(exportedXml, presetId).toContain('<Input name="enemyFirePen" number="0" />');
      expect(exportedXml, presetId).toContain('<Input name="enemyColdPen" number="0" />');
      expect(exportedXml, presetId).toContain('<Input name="enemyLightningPen" number="0" />');
      const reimported = xmlToBuild(exportedXml);
      expect(reimported.config.rawInputs?.bossSkillPreset, presetId).toBe(presetId);
      for (const key of ['enemyPhysicalOverwhelm', 'enemyFirePen', 'enemyColdPen', 'enemyLightningPen', 'enemyChaosPen'] as const) {
        expect(reimported.config.rawInputs, `${presetId} ${key}`).not.toHaveProperty(key);
      }
    }

    // Desktop PoB 2 SaveDB reimport: explicit Desktop edits (detected via <Placeholder>) drop stale bossSkillPreset and preserve user pen
    const poe2DesktopSavedXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" ascendClassId="0" nodes=""/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"/></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="bossSkillPreset" string="poe2_arbiter_flame_corridor"/>
    <Input name="enemyDamageType" string="Spell"/>
    <Input name="enemyPhysicalDamage" number="0"/>
    <Input name="enemyFireDamage" number="8200"/>
    <Input name="enemyColdDamage" number="0"/>
    <Input name="enemyLightningDamage" number="0"/>
    <Input name="enemyChaosDamage" number="0"/>
    <Input name="enemyFirePen" number="15"/>
    <Placeholder name="enemyColdPen" number="3"/>
    <Placeholder name="enemyLightningPen" number="3"/>
  </ConfigSet></Config>
</PathOfBuilding2>`;
    const importedPoe2DesktopEdit = xmlToBuild(poe2DesktopSavedXml);
    expect(importedPoe2DesktopEdit.config.rawInputs).not.toHaveProperty('bossSkillPreset');
    expect(importedPoe2DesktopEdit.config.rawInputs?.enemyFirePen).toBe(15);
    expect(buildToPobXml(importedPoe2DesktopEdit)).toContain('<Input name="enemyFirePen" number="15" />');

    // Untouched Desktop PoB 2 SaveDB (with explicit 0% elemental pens matching exported XML) retains native preset
    const poe2DesktopUntouchedXml = poe2DesktopSavedXml.replace(
      '<Input name="enemyFirePen" number="15"/>',
      '<Input name="enemyFirePen" number="0"/>\n    <Input name="enemyColdPen" number="0"/>\n    <Input name="enemyLightningPen" number="0"/>',
    );
    const importedPoe2DesktopUntouched = xmlToBuild(poe2DesktopUntouchedXml);
    expect(importedPoe2DesktopUntouched.config.rawInputs?.bossSkillPreset).toBe('poe2_arbiter_flame_corridor');
    expect(importedPoe2DesktopUntouched.config.rawInputs).not.toHaveProperty('enemyFirePen');

    // Desktop PoB 2 clear of Fire penetration (omitted enemyFirePen with Desktop tier Placeholder) drops stale tag
    const poe2DesktopClearedFirePenXml = poe2DesktopSavedXml
      .replace('<Input name="enemyFirePen" number="15"/>', '<Input name="enemyColdPen" number="0"/>\n    <Input name="enemyLightningPen" number="0"/>')
      .replace('<Placeholder name="enemyColdPen" number="3"/>', '<Placeholder name="enemyFirePen" number="3"/>\n    <Placeholder name="enemyColdPen" number="3"/>');
    const importedPoe2DesktopCleared = xmlToBuild(poe2DesktopClearedFirePenXml);
    expect(importedPoe2DesktopCleared.config.rawInputs).not.toHaveProperty('bossSkillPreset');
    expect(importedPoe2DesktopCleared.config.rawInputs).not.toHaveProperty('enemyFirePen');
    expect(importedPoe2DesktopCleared.config.rawInputs?.enemyColdPen).toBe(0);
    expect(importedPoe2DesktopCleared.config.rawInputs?.enemyLightningPen).toBe(0);

    // Distance-only legacy PoE 2 XML (<Placeholder name="enemyDistance"/>) preserves distance fallback without misclassifying as Desktop SaveDB
    for (const [label, extraInput] of [
      ['stale Fire pen', '<Input name="enemyFirePen" number="15"/>'],
      ['stale Phys overwhelm', '<Input name="enemyPhysicalOverwhelm" number="15"/>'],
      ['no stale input', ''],
    ] as const) {
      const legacyDistXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="None" mainSocketGroup="1"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="2" ascendClassId="0" nodes=""/></Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"/></Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="bossSkillPreset" string="poe2_arbiter_flame_corridor"/>
    <Input name="enemyDamageType" string="Spell"/>
    <Input name="enemyPhysicalDamage" number="0"/>
    <Input name="enemyFireDamage" number="8200"/>
    <Input name="enemyColdDamage" number="0"/>
    <Input name="enemyLightningDamage" number="0"/>
    <Input name="enemyChaosDamage" number="0"/>
    ${extraInput}
    <Placeholder name="enemyDistance" number="30"/>
  </ConfigSet></Config>
</PathOfBuilding2>`;
      const importedLegacyDist = xmlToBuild(legacyDistXml);
      expect(importedLegacyDist.config.rawInputs?.bossSkillPreset, label).toBe('poe2_arbiter_flame_corridor');
      expect(importedLegacyDist.config.rawInputs?.enemyDistancePlaceholder, label).toBe(30);
      for (const key of ['enemyPhysicalOverwhelm', 'enemyFirePen', 'enemyColdPen', 'enemyLightningPen', 'enemyChaosPen'] as const) {
        expect(importedLegacyDist.config.rawInputs, `${label} ${key}`).not.toHaveProperty(key);
      }
    }

    // Positive controls: genuine custom hits and Desktop skill overrides retain their explicit penetration
    const customSaved = createSamplePoe1Build();
    customSaved.config.enemyIsBoss = 'Pinnacle';
    customSaved.config.rawInputs = { bossSkillPreset: 'custom', enemyFireDamage: 34000, enemyFirePen: 15 };
    expect(buildToPobXml(customSaved)).toContain('<Input name="enemyFirePen" number="15" />');

    const desktopOverrideSaved = createSamplePoe1Build();
    desktopOverrideSaved.config.enemyIsBoss = 'Pinnacle';
    desktopOverrideSaved.config.rawInputs = {
      presetBossSkills: 'Maven Memory Game',
      enemyIsBoss: 'Uber',
      __enemyIsUber: true,
      enemyFirePen: 15,
    };
    const desktopOverrideXml = buildToPobXml(desktopOverrideSaved);
    expect(desktopOverrideXml).toContain('<Input name="presetBossSkills" string="Maven Memory Game" />');
    expect(desktopOverrideXml).toContain('<Input name="enemyFirePen" number="15" />');

    // R13-P2-1: Returned Desktop PoB 1 saves that retain WebPoB's `bossSkillPreset` tag drop the stale native tag
    // whenever Desktop edited damage, penetration, roll range, tier, or skill, while preserving native handling when untouched.
    for (const extra of [
      '<Input name="enemyColdDamage" number="40000"/>',
      '<Input name="enemyFirePen" number="15"/>',
      '<Input name="enemyPhysicalDamage" number="0"/>',
    ] as const) {
      const tagged = importHit(`
        <Input name="enemyIsBoss" string="Uber"/>
        <Input name="presetBossSkills" string="Maven Memory Game"/>
        <Input name="bossSkillPreset" string="uber_maven_memory_game"/>
        ${extra}`);
      const untagged = importHit(`
        <Input name="enemyIsBoss" string="Uber"/>
        <Input name="presetBossSkills" string="Maven Memory Game"/>
        ${extra}`);
      expect(tagged.config.rawInputs).not.toHaveProperty('bossSkillPreset');
      expect(tagged.config.rawInputs).toEqual(untagged.config.rawInputs);
      expect(buildToPobXml(tagged)).toBe(buildToPobXml(untagged));
    }

    const untouchedDesktopSave = importHit(`
      <Input name="enemyIsBoss" string="Uber"/>
      <Input name="presetBossSkills" string="Maven Memory Game"/>
      <Input name="bossSkillPreset" string="uber_maven_memory_game"/>`);
    expect(untouchedDesktopSave.config.rawInputs).toMatchObject({
      bossSkillPreset: 'uber_maven_memory_game',
      enemyPhysicalDamage: 0,
      enemyFireDamage: 40820,
      enemyColdDamage: 40820,
      enemyLightningDamage: 40820,
      enemyChaosDamage: 0,
    });
    expect(untouchedDesktopSave.config.rawInputs).not.toHaveProperty('presetBossSkills');

    // R14-P2-1: Clearing `presetBossSkills` to `None` in Desktop PoB 1 (`ConfigTab:Save` elides default `"None"`
    // and `"Average"` while writing `<Placeholder>` tags and retaining `<Input name="bossSkillPreset" .../>`)
    // strips the stale WebPoB tag and matches the single-line control across import and re-export.
    for (const [id, tierAttr, inputs] of [
      [
        'uber_maven_memory_game',
        '<Input name="enemyIsBoss" string="Uber"/>',
        '<Input name="enemyPhysicalDamage" number="30615"/><Input name="enemyFireDamage" number="0"/><Input name="enemyColdDamage" number="0"/><Input name="enemyLightningDamage" number="0"/><Input name="enemyChaosDamage" number="0"/>',
      ],
      [
        'maven_memory_game',
        '',
        '<Input name="enemyPhysicalDamage" number="28923"/><Input name="enemyFireDamage" number="0"/><Input name="enemyColdDamage" number="0"/><Input name="enemyLightningDamage" number="0"/><Input name="enemyChaosDamage" number="0"/>',
      ],
      [
        'uber_sirus_meteor',
        '<Input name="enemyIsBoss" string="Uber"/>',
        '<Input name="enemyPhysicalDamage" number="49866"/><Input name="enemyFireDamage" number="0"/><Input name="enemyColdDamage" number="0"/><Input name="enemyLightningDamage" number="0"/><Input name="enemyChaosDamage" number="0"/>',
      ],
      [
        'sirus_meteor',
        '',
        '<Input name="enemyPhysicalDamage" number="31261"/><Input name="enemyFireDamage" number="0"/><Input name="enemyColdDamage" number="0"/><Input name="enemyLightningDamage" number="0"/><Input name="enemyChaosDamage" number="0"/>',
      ],
      [
        'uber_shaper_slam',
        '<Input name="enemyIsBoss" string="Uber"/>',
        '<Input name="enemyPhysicalDamage" number="27404"/><Input name="enemyFireDamage" number="0"/><Input name="enemyColdDamage" number="0"/><Input name="enemyLightningDamage" number="0"/><Input name="enemyChaosDamage" number="0"/>',
      ],
      [
        'uber_atziri_flameblast',
        '<Input name="enemyIsBoss" string="Uber"/><Input name="enemyLevel" number="83"/>',
        '<Input name="enemyPhysicalDamage" number="0"/><Input name="enemyFireDamage" number="24430"/><Input name="enemyColdDamage" number="0"/><Input name="enemyLightningDamage" number="0"/><Input name="enemyChaosDamage" number="0"/><Input name="enemyFirePen" number="10"/>',
      ],
    ] as const) {
      const placeholders = '<Placeholder name="enemyPhysicalDamage" number="3044"/><Placeholder name="enemyDamageRollRange" number="70"/>';
      const clearedTagged = importHit(`
        <Input name="bossSkillPreset" string="${id}"/>
        ${tierAttr}
        ${inputs}
        ${placeholders}`);
      const clearedControl = importHit(`
        ${tierAttr}
        ${inputs}
        ${placeholders}`);
      expect(clearedTagged.config.rawInputs, `${id} cleared drops bossSkillPreset`).not.toHaveProperty('bossSkillPreset');
      expect(clearedTagged.config.rawInputs, `${id} cleared rawInputs parity`).toEqual(clearedControl.config.rawInputs);
      expect(buildToPobXml(clearedTagged), `${id} cleared export parity`).toBe(buildToPobXml(clearedControl));
    }

    // R15-P2-1: Editing native `uber_atziri_flameblast` from Uber to Pinnacle in Desktop PoB 1 (`enemyIsBoss` omitted as default `"Pinnacle"`)
    // drops `bossSkillPreset="uber_atziri_flameblast"`, preserves `config.enemyIsBoss === 'Pinnacle'` (not Guardian/Uber),
    // and re-exports `enemyIsBoss="Pinnacle"` identically to the single-line control.
    const atziriPinnacleInputs = `
      <Input name="presetBossSkills" string="Atziri Flameblast"/>
      <Input name="enemyLevel" number="83"/>
      <Input name="enemyDamageType" string="Spell"/>
      <Input name="enemyPhysicalDamage" number="0"/>
      <Input name="enemyFireDamage" number="24430"/>
      <Input name="enemyColdDamage" number="0"/>
      <Input name="enemyLightningDamage" number="0"/>
      <Input name="enemyChaosDamage" number="0"/>
      <Input name="enemyFirePen" number="10"/>
      <Placeholder name="enemyFireDamage" number="73722"/>
      <Placeholder name="enemyDamageRollRange" number="70"/>`;
    const atziriPinnacleTagged = importHit(`
      <Input name="bossSkillPreset" string="uber_atziri_flameblast"/>
      ${atziriPinnacleInputs}`);
    const atziriPinnacleControl = importHit(atziriPinnacleInputs);
    expect(atziriPinnacleTagged.config.enemyIsBoss).toBe('Pinnacle');
    expect(atziriPinnacleTagged.config.rawInputs).not.toHaveProperty('bossSkillPreset');
    expect(atziriPinnacleTagged.config.rawInputs).not.toHaveProperty('__enemyIsUber');
    expect(atziriPinnacleTagged.config.rawInputs).toEqual(atziriPinnacleControl.config.rawInputs);
    const atziriPinnacleXml = buildToPobXml(atziriPinnacleTagged);
    expect(atziriPinnacleXml).toContain('<Input name="enemyIsBoss" string="Pinnacle" />');
    expect(atziriPinnacleXml).not.toContain('uber_atziri_flameblast');
    expect(atziriPinnacleXml).toBe(buildToPobXml(atziriPinnacleControl));

    // Editing enemyLevel below Lv.80 (e.g. 72 -> 3.6x convMult) keeps canonical pre-conversion Physical on export & reimport
    for (const [id, expectedBasePhys] of [
      ['uber_sirus_meteor', 49866],
      ['sirus_meteor', 31261],
      ['uber_maven_memory_game', 30615],
      ['maven_memory_game', 28923],
    ] as const) {
      const b = createSamplePoe1Build();
      Object.assign(b.config, buildEnemyHitConfigPatchFromPreset(undefined, findBossSkillPreset('poe1', id)!, b.config));
      b.config.enemyLevel = 72;
      const xml72 = buildToPobXml(b);
      expect(xml72).toContain(`<Input name="enemyLevel" number="72" />`);
      expect(xml72).toContain(`<Input name="enemyPhysicalDamage" number="${expectedBasePhys}" />`);
      const presetDef = findBossSkillPreset('poe1', id)!;
      const reimported72 = xmlToBuild(xml72);
      expect(reimported72.config.enemyLevel).toBe(72);
      expect(reimported72.config.rawInputs).toMatchObject({
        bossSkillPreset: id,
        enemyPhysicalDamage: presetDef.damage.Physical,
        enemyFireDamage: presetDef.damage.Fire,
        enemyColdDamage: presetDef.damage.Cold,
        enemyLightningDamage: presetDef.damage.Lightning,
        enemyChaosDamage: presetDef.damage.Chaos,
      });
      expect(reimported72.config.rawInputs).not.toHaveProperty('presetBossSkills');
    }

    // Incompatible historical 5-component Sirus shares omit presetBossSkills and emit explicit 0 elemental pen
    for (const [id, tier, lv, val] of [
      ['uber_sirus_meteor', 'Uber', 85, 11647],
      ['sirus_meteor', 'Pinnacle', 84, 6851],
    ] as const) {
      const legacySirus = importHit(`
        <Input name="enemyIsBoss" string="${tier}"/>
        <Input name="enemyLevel" number="${lv}"/>
        <Input name="bossSkillPreset" string="${id}"/>
        <Input name="enemyDamageType" string="Spell"/>
        <Input name="enemyPhysicalDamage" number="${val}"/>
        <Input name="enemyFireDamage" number="${val}"/>
        <Input name="enemyColdDamage" number="${val}"/>
        <Input name="enemyLightningDamage" number="${val}"/>
        <Input name="enemyChaosDamage" number="${val}"/>`);
      const legacyXml = buildToPobXml(legacySirus);
      expect(legacyXml).not.toContain('presetBossSkills');
      for (const ele of ['Fire', 'Cold', 'Lightning']) {
        expect(legacyXml).toContain(`<Input name="enemy${ele}Pen" number="0" />`);
      }
      for (const type of ['Physical', 'Fire', 'Cold', 'Lightning', 'Chaos']) {
        expect(legacyXml).toContain(`<Input name="enemy${type}Damage" number="${val}" />`);
      }
      const restoredLegacySirus = xmlToBuild(legacyXml);
      expect(restoredLegacySirus.config.rawInputs).toMatchObject({
        bossSkillPreset: id,
        enemyPhysicalDamage: val,
        enemyFireDamage: val,
        enemyColdDamage: val,
        enemyLightningDamage: val,
        enemyChaosDamage: val,
      });
    }
  });

  it.each(['poe1', 'poe2'] as const)('round-trips all 12 %s inputs through XML and share codes', game => {
    const build = game === 'poe1' ? createSamplePoe1Build() : createSamplePoe2Build();
    const hit = {
      bossSkillPreset: 'custom', enemyDamageType: 'SpellProjectile',
      enemyPhysicalDamage: 500, enemyFireDamage: 0, enemyColdDamage: 700,
      enemyLightningDamage: 800, enemyChaosDamage: 900, enemyPhysicalOverwhelm: 20,
      enemyFirePen: 0, enemyColdPen: 25, enemyLightningPen: 12, enemyChaosPen: 7,
    } satisfies Record<typeof ENEMY_HIT_RAW_INPUT_KEYS[number], string | number>;
    build.config.rawInputs = hit;
    const xml = buildToPobXml(build);
    expect(xml).toContain('<Input name="enemyFirePen" number="0" />');
    for (const restored of [xmlToBuild(xml), importBuildFromCode(encodeBuildToPobCode(build)).build]) {
      expect(restored.config.rawInputs).toMatchObject(hit);
    }
  });

  it('preserves Shaper Slam zero components and leaves unset penetration absent', () => {
    const build = createSamplePoe1Build();
    const patch = buildEnemyHitConfigPatchFromPreset(undefined, findBossSkillPreset('poe1', 'shaper_slam')!);
    Object.assign(build.config, patch);
    expect(buildToPobXml(build)).toContain('<Input name="enemyFireDamage" number="0" />');
    const restored = importBuildFromCode(encodeBuildToPobCode(build)).build;
    expect(restored.config.rawInputs).toMatchObject(patch.rawInputs!);
    expect(restored.config.rawInputs).not.toHaveProperty('enemyColdPen');
  });

  it('preserves Uber Boss tier across PoE 1 share-code round trip without leaking internal snapshot keys', () => {
    const build = createSamplePoe1Build();
    const patch = buildEnemyHitConfigPatchFromPreset(
      {},
      findBossSkillPreset('poe1', 'uber_shaper_slam')!,
      { enemyLevel: 84, enemyIsBoss: 'Pinnacle' },
    );
    Object.assign(build.config, patch);
    const xml = buildToPobXml(build);
    expect(xml).toContain('<Input name="enemyIsBoss" string="Uber" />');
    expect(xml).not.toContain('_prePreset');
    expect(xml).not.toContain('__enemyIsUber');
    const restored = importBuildFromCode(encodeBuildToPobCode(build)).build;
    expect(restored.config.enemyLevel).toBe(85);
    expect(restored.config.enemyIsBoss).toBe('Pinnacle');
    expect(restored.config.rawInputs?.bossSkillPreset).toBe('uber_shaper_slam');
    expect(restored.config.rawInputs?.enemyIsBoss).toBe('Uber');
    expect(restored.config.rawInputs?.__enemyIsUber).toBe(true);
  });
});

describe('PoE 2 planner metadata', () => {
  it('round-trips escaped rich text in slot order through XML and share codes independently of Notes', () => {
    const build = createSamplePoe2Build();
    build.notes = 'Ordinary notes & <WebPoBPlanner />\nLeave "these" alone.';
    build.poe2Planner = {
      name: 'Knight & "Shield"',
      author: "Tester's <guide> &amp;",
      description: '<gold>{【可妥协】} & <b>{"生命"}>\nSecond line',
      slotNotes: {
        'Ring 1': { text: 'Use "resistance" & speed', mode: 'replace' },
        'Body Armour': { text: '<red>{【必选】}\n+60 to Spirit', mode: 'append' },
        Helmet: { text: 'Armour > 100 & cost < 10' },
      },
    };
    const xml = buildToPobXml(build);
    expect(xml).toContain([
      '</Notes>',
      '  <WebPoBPlanner version="1" name="Knight &amp; &quot;Shield&quot;" author="Tester&apos;s &lt;guide&gt; &amp;amp;">',
      '    <Description>&lt;gold&gt;{【可妥协】} &amp; &lt;b&gt;{&quot;生命&quot;}&gt;\nSecond line</Description>',
      '    <SlotNote slot="Helmet" mode="prepend">Armour &gt; 100 &amp; cost &lt; 10</SlotNote>',
      '    <SlotNote slot="Body Armour" mode="append">&lt;red&gt;{【必选】}\n+60 to Spirit</SlotNote>',
      '    <SlotNote slot="Ring 1" mode="replace">Use &quot;resistance&quot; &amp; speed</SlotNote>',
      '  </WebPoBPlanner>',
      '</PathOfBuilding2>',
    ].join('\n'));
    for (const restored of [xmlToBuild(xml), importBuildFromCode(encodeBuildToPobCode(build)).build]) {
      expect(restored.poe2Planner).toStrictEqual(build.poe2Planner);
      expect(restored.notes).toBe(build.notes);
    }
  });

  it('accepts self-closing metadata and omits empty fields and sections', () => {
    const build = xmlToBuild(`<PathOfBuilding2><Build className="Warrior" />
      <WebPoBPlanner version="1" author="A &amp; B" /></PathOfBuilding2>`);
    expect(build.poe2Planner).toEqual({ author: 'A & B' });
    expect(buildToPobXml(build)).toContain('<WebPoBPlanner version="1" author="A &amp; B">\n  </WebPoBPlanner>');
    build.poe2Planner = { name: ' ', author: '', description: ' ', slotNotes: { Helmet: { text: '' } } };
    expect(buildToPobXml(build)).not.toContain('WebPoBPlanner');
    expect(xmlToBuild('<PathOfBuilding2><WebPoBPlanner /></PathOfBuilding2>')).not.toHaveProperty('poe2Planner');
  });

  it('drops unknown and prototype slots, normalizes invalid modes and limits lengths', () => {
    const long = 'x'.repeat(POE2_PLANNER_MAX_TEXT_LENGTH + 1);
    const longSlot = 'y'.repeat(POE2_PLANNER_MAX_SLOT_TEXT_LENGTH + 1);
    const build = xmlToBuild(`<PathOfBuilding2><Build className="Warrior" />
      <WebPoBPlanner name="${long}" author="${long}">
        <Description>${long}</Description>
        <SlotNote slot="Unknown">unknown</SlotNote>
        <SlotNote slot="__proto__">unsafe</SlotNote>
        <SlotNote slot="constructor">unsafe</SlotNote>
        <SlotNote slot="Boots" mode="other">${longSlot}</SlotNote>
      </WebPoBPlanner></PathOfBuilding2>`);
    const text = long.slice(0, POE2_PLANNER_MAX_TEXT_LENGTH);
    const slotText = longSlot.slice(0, POE2_PLANNER_MAX_SLOT_TEXT_LENGTH);
    const label = long.slice(0, POE2_PLANNER_MAX_META_LENGTH);
    expect(build.poe2Planner).toStrictEqual({
      name: label, author: label, description: text, slotNotes: { Boots: { text: slotText } },
    });
    expect(buildToPobXml(build)).toContain('<SlotNote slot="Boots" mode="prepend">');
  });

  it('ignores planner metadata in both directions for PoE 1', () => {
    const build = createSamplePoe1Build();
    build.poe2Planner = { description: 'Only PoE 2' };
    expect(buildToPobXml(build)).not.toContain('WebPoBPlanner');
    const restored = xmlToBuild(`<PathOfBuilding><Build className="Ranger" />
      <Notes>Keep me</Notes><WebPoBPlanner name="Ignore" /></PathOfBuilding>`);
    expect(restored.game).toBe('poe1');
    expect(restored).not.toHaveProperty('poe2Planner');
    expect(restored.notes).toBe('Keep me');
  });
});

describe('PoE 2 Squire equipment preservation', () => {
  beforeAll(() => registerGemsData('poe2', JSON.parse(readFileSync(
    new URL('../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8'))));
  it('round-trips six Squire slots alongside all three player weapon sets', () => {
    const slots = ['Weapon 1', 'Weapon 2', 'Weapon 1 Swap', 'Weapon 2 Swap',
      'Weapon 1 Set 3', 'Weapon 2 Set 3', ...POE2_SQUIRE_SLOTS] as const;
    const build = createSamplePoe2Build();
    build.items = {};
    build.equipped = {};
    build.itemSets = undefined;
    slots.forEach((slot, index) => {
      const id = String(index + 1);
      build.items[id] = { id, name: `Test Gear ${index}`, rarity: 'RARE', slotType: slot,
        baseName: slot.includes('Weapon') ? 'Long Quarterstaff' : slot.slice(7),
        quality: 0, implicits: [], explicits: ['+10 to Strength'] };
      build.equipped[slot] = id;
    });
    for (const restored of [xmlToBuild(buildToPobXml(build)), importBuildFromCode(encodeBuildToPobCode(build)).build]) {
      slots.forEach((slot, index) => {
        expect(restored.items[restored.equipped[slot]!]!.name).toBe(`Test Gear ${index}`);
      });
    }
  });

  it('keeps an unbound Pillar from item 18 alongside Summon Squire', () => {
    const build = xmlToBuild(`<PathOfBuilding2><Build className="Warrior" />
      <Skills><Skill enabled="true"><Gem nameSpec="Summon Squire" skillId="SquireCompanionPlayer" level="20" /></Skill></Skills>
      <Items><Item id="18">Rarity: UNIQUE
Pillar of the Caged God
Long Quarterstaff
Implicits: 0
12% increased Weapon Damage per 10 Strength</Item></Items></PathOfBuilding2>`);
    expect(build.items.imp_item_18?.name).toBe('Pillar of the Caged God');
    // The serializer assigns consecutive numeric IDs to all items.
    for (const restored of [build, importBuildFromCode(encodeBuildToPobCode(build)).build]) {
      const pillar = Object.values(restored.items).find(item => item.name === 'Pillar of the Caged God');
      expect(pillar?.baseName).toBe('Long Quarterstaff');
      expect(Object.values(restored.equipped)).not.toContain(pillar!.id);
      expect(restored.skills[0]?.gems[0]?.gemId).toBe('poe2_summonsquire');
    }
  });

  it.each(['GGG', 'WeGame'])('binds %s aliases and preserves only unmapped wearable items', api => {
    const items = ['SquireWeapon', 'SquireOffhand', 'SquireHelm', 'SquireBodyArmour', 'SquireGloves',
      'SquireBoots', 'FutureEquipment', 'MainInventory', 'Stash', 'Backpack', 'FutureCurrency'].map((inventoryId, i) => ({
      inventoryId, name: `Test Gear ${i}`, frameType: 2,
      baseType: ['Long Quarterstaff', 'Shield', 'Helmet', 'Body Armour', 'Gloves', 'Boots'][i] ??
        (i === 10 ? 'Chaos Orb' : 'Long Quarterstaff'),
    }));
    const build = api === 'GGG'
      ? parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { items, character: { class: 'Warrior' } } })
      : parseWeGamePoe2Build({ equipments: { equipments: items } });
    POE2_SQUIRE_SLOTS.forEach((slot, i) => expect(build.items[build.equipped[slot]!]!.name).toBe(`Test Gear ${i}`));
    expect(Object.values(build.items)).toHaveLength(7);
    expect(Object.values(build.items).filter(item => !Object.values(build.equipped).includes(item.id))
      .map(item => item.name)).toEqual(['Test Gear 6']);
  });
});

describe.each([['poe1', 'PathOfBuilding'], ['poe2', 'PathOfBuilding2']])('%s movement config', (game, root) => {
  it.each([
    [true, 'number="3"', true, 3],
    [false, 'number="0"', false, 0],
    [true, 'boolean="true"', true, undefined],
  ] as const)('preserves moving=%s and stationary %s in XML and share codes', (moving, input, stationary, seconds) => {
    const movingXml = `<Input name="conditionMoving" boolean="${moving}" />`;
    const stationaryXml = `<Input name="conditionStationary" ${input} />`;
    const build = xmlToBuild(`<${root}><Build className="Ranger" /><Config>${movingXml}${stationaryXml}</Config></${root}>`);
    const xml = buildToPobXml(build);
    expect(xml).toContain(movingXml);
    expect(xml).toContain(stationaryXml);
    expect(xml.match(/name="conditionStationary"/g)).toHaveLength(1);
    expect(xml).not.toContain('name="multiplierStationarySeconds"');
    for (const restored of [build, xmlToBuild(xml), importBuildFromCode(encodeBuildToPobCode(build)).build]) {
      expect(restored.game).toBe(game);
      expect(restored.config.rawInputs?.conditionMoving).toBe(moving);
      expect(restored.config.rawInputs?.conditionStationary).toBe(stationary);
      expect(restored.config.rawInputs?.multiplierStationarySeconds).toBe(seconds);
    }
  });
});

describe('PoE 2 Withered and Hazard config round-trips', () => {
  it.each([0, 4, 10])('round-trips %i Withered stacks from you and Hazard inputs without duplicate XML inputs', stacks => {
    const build = createSamplePoe2Build();
    build.config.witheredStacksFromYou = stacks;
    build.config.rawInputs = { witheredStacksFromYou: 99, multiplierHazardsTriggeredPast8s: 7 };
    const xml = buildToPobXml(build);
    expect(xml.match(/name="witheredStacksFromYou"/g)).toHaveLength(1);
    expect(xml).toContain(`<Input name="witheredStacksFromYou" number="${stacks}" />`);
    expect(xml).toContain('<Input name="multiplierHazardsTriggeredPast8s" number="7" />');
    for (const restored of [xmlToBuild(xml), importBuildFromCode(encodeBuildToPobCode(build)).build]) {
      expect(restored.config.witheredStacksFromYou).toBe(stacks);
      expect(restored.config.rawInputs?.multiplierHazardsTriggeredPast8s).toBe(7);
    }
  });

  it.each([['-3', 0], ['3.9', 3], ['15', 10], ['NaN', undefined], ['Infinity', undefined], ['', undefined], [' ', undefined]])(
    'normalizes Withered input %j to %j', (value, expected) => {
      const restored = xmlToBuild(`<PathOfBuilding2><Build className="Witch" /><Config><Input name="witheredStacksFromYou" number="${value}" /></Config></PathOfBuilding2>`);
      expect(restored.config.witheredStacksFromYou).toBe(expected);
    },
  );

  it('omits the typed field and XML input when no value is present, preserving zero Hazard counts', () => {
    const build = xmlToBuild('<PathOfBuilding2><Build className="Witch" /><Config><Input name="multiplierHazardsTriggeredPast8s" number="0" /></Config></PathOfBuilding2>');
    expect(build.config.witheredStacksFromYou).toBeUndefined();
    expect(buildToPobXml(build)).not.toContain('name="witheredStacksFromYou"');
    expect(xmlToBuild(buildToPobXml(build)).config.rawInputs?.multiplierHazardsTriggeredPast8s).toBe(0);
  });
});

describe('PoE 2 Festering Wounds config', () => {
  const inputNames = ['multiplierFesteringWounds', 'multiplierFesteringWoundStackCount', 'multiplierFesteringWoundStack'];
  const rawAliases = Object.fromEntries(inputNames.map(name => [name, 15]));

  it.each([[0, undefined], [0.9, undefined], [12, 12], [25, 20], [8.9, 8]])('exports %s stacks as %s in XML and share codes', (stacks, expected) => {
    const build = createSamplePoe2Build();
    build.tree.treeVersion = '1_0';
    build.config.festeringWoundsStacks = stacks;
    build.config.rawInputs = rawAliases;
    const xml = buildToPobXml(build);
    expect(xml.match(/name="multiplierFesteringWounds"/g) ?? []).toHaveLength(expected === undefined ? 0 : 1);
    if (expected !== undefined) expect(xml).toContain(`<Input name="multiplierFesteringWounds" number="${expected}" />`);
    expect(xml).not.toContain('name="multiplierFesteringWoundStack');
    for (const restored of [xmlToBuild(xml), importBuildFromCode(encodeBuildToPobCode(build)).build]) {
      expect(restored.config.festeringWoundsStacks).toBe(expected);
    }
  });

  it.each([
    ['multiplierFesteringWounds', '15', 15],
    ['multiplierFesteringWoundStackCount', 15, 15],
    ['multiplierFesteringWoundStack', 14, 14],
  ] as const)('exports raw-only %s (%j) as the canonical input', (key, value, expected) => {
    const build = createSamplePoe2Build();
    build.tree.treeVersion = '1_0';
    build.config = { ...createDefaultConfig(), rawInputs: { [key]: value } };
    const xml = buildToPobXml(build);
    expect(xml).toContain(`<Input name="multiplierFesteringWounds" number="${expected}" />`);
    expect(xml).not.toContain('name="multiplierFesteringWoundStack');
    const restored = xmlToBuild(xml);
    expect(restored.config.festeringWoundsStacks).toBe(expected);
    for (const name of inputNames) expect(restored.config.rawInputs ?? {}).not.toHaveProperty(name);
  });

  it.each(inputNames)('normalizes numeric %s inputs', key => {
    for (const [value, expected] of [
      ['12', 12], ['15.9', 15], ['25', 20], ['-3', undefined], ['0', undefined], ['0.5', undefined],
      ['abc', undefined], ['', undefined], [' ', undefined], ['NaN', undefined], ['Infinity', undefined],
    ] as const) {
      const build = xmlToBuild(`<PathOfBuilding2><Build className="Witch" /><Tree><Spec treeVersion="1_0" /></Tree><Config><Input name="${key}" number="${value}" /></Config></PathOfBuilding2>`);
      expect(build.config.festeringWoundsStacks).toBe(expected);
      expect(build.config.rawInputs ?? {}).not.toHaveProperty(key);
    }
  });

  it.each(inputNames)('clears previously imported %s stacks', key => {
    const build = xmlToBuild(`<PathOfBuilding2><Build className="Witch" /><Config><Input name="${key}" number="15" /></Config></PathOfBuilding2>`);
    expect(build.config.festeringWoundsStacks).toBe(15);
    expect(buildToPobXml(build)).toContain('<Input name="multiplierFesteringWounds" number="15" />');
    for (const cleared of [0, undefined]) {
      build.config.festeringWoundsStacks = cleared;
      const xml = buildToPobXml(build);
      expect(xml).not.toContain('name="multiplierFesteringWound');
      expect(xmlToBuild(xml).config.festeringWoundsStacks).toBeUndefined();
    }
  });

  it('isolates the aliases and typed field from PoE 1', () => {
    const configXml = `<Config>${inputNames.map(name => `<Input name="${name}" number="12" />`).join('')}</Config>`;
    const build = xmlToBuild(`<PathOfBuilding><Build className="Witch" />${configXml}</PathOfBuilding>`);
    expect(build.game).toBe('poe1');
    expect(build.config.festeringWoundsStacks).toBeUndefined();
    for (const name of inputNames) expect(build.config.rawInputs ?? {}).not.toHaveProperty(name);
    build.config.rawInputs = rawAliases;
    expect(buildToPobXml(build)).not.toContain('name="multiplierFesteringWound');
    build.config.festeringWoundsStacks = 15;
    expect(buildToPobXml(build)).not.toContain('name="multiplierFesteringWound');
  });

  it.each(['0_5', '0-5', 'v0_5', 'V0.5', ' 0_5 '])('strips the aliases when the active PoE 2 tree is %j', treeVersion => {
    const configXml = `<Config>${inputNames.map(name => `<Input name="${name}" number="12" />`).join('')}</Config>`;
    const treeXml = `<Tree activeSpec="2"><Spec treeVersion="1_0" /><Spec treeVersion="${treeVersion}" /></Tree>`;
    for (const sections of [configXml + treeXml, treeXml + configXml]) {
      const build = xmlToBuild(`<PathOfBuilding2><Build className="Witch" />${sections}</PathOfBuilding2>`);
      expect(build.activeTreeSpecIndex).toBe(1);
      expect(build.config.festeringWoundsStacks).toBeUndefined();
      for (const name of inputNames) expect(build.config.rawInputs ?? {}).not.toHaveProperty(name);

      build.config.rawInputs = rawAliases;
      expect(buildToPobXml(build)).not.toContain('name="multiplierFesteringWound');
      build.config.festeringWoundsStacks = 15;
      expect(buildToPobXml(build)).not.toContain('name="multiplierFesteringWound');
    }
  });

  it.each(['<Spec treeVersion="0-5" />', '<Spec treeVersion="0-5" /><Spec treeVersion="v0_5" />'])('strips the aliases when all PoE 2 specs are legacy: %s', specs => {
    const configXml = `<Config>${inputNames.map(name => `<Input name="${name}" number="12" />`).join('')}</Config>`;
    const sections = `<Tree>${specs}</Tree>${configXml}`;
    const build = xmlToBuild(`<PathOfBuilding2><Build className="Witch" />${sections}</PathOfBuilding2>`);
    expect(build.config.festeringWoundsStacks).toBeUndefined();
    for (const name of inputNames) expect(build.config.rawInputs ?? {}).not.toHaveProperty(name);
  });

  it('preserves alias precedence across XML order and skips invalid raw values', () => {
    const build = xmlToBuild(`<PathOfBuilding2><Build className="Witch" /><Tree><Spec treeVersion="1_0" /></Tree><Config>
      <Input name="multiplierFesteringWounds" number="12" />
      <Input name="multiplierFesteringWoundStack" number="14" />
      <Input name="multiplierFesteringWoundStackCount" number="13" />
    </Config></PathOfBuilding2>`);
    expect(build.config.festeringWoundsStacks).toBe(12);
    delete build.config.festeringWoundsStacks;
    build.config.rawInputs = {
      multiplierFesteringWounds: true, multiplierFesteringWoundStackCount: ' ', multiplierFesteringWoundStack: '14.9',
    };
    expect(buildToPobXml(build)).toContain('<Input name="multiplierFesteringWounds" number="14" />');
    build.config.rawInputs.multiplierFesteringWoundStackCount = '13';
    expect(buildToPobXml(build)).toContain('<Input name="multiplierFesteringWounds" number="13" />');
  });
});

describe('pobCode enemy defense config round-trip & upstream defaults', () => {
  it.each([true, false])('preserves PoE 2 Armour Broken=%s and custom break amounts in XML and codes', enabled => {
    for (const amount of [undefined, 0, 5000]) {
      const build = createSamplePoe2Build();
      build.config.rawInputs = { conditionEnemyArmourBroken: enabled,
        ...(amount === undefined ? {} : { multiplierArmourBreak: amount }) };
      const xml = buildToPobXml(build);
      expect(xml).toContain(`<Input name="conditionEnemyArmourBroken" boolean="${enabled}" />`);
      if (amount === undefined) expect(xml).not.toContain('name="multiplierArmourBreak"');
      else expect(xml).toContain(`<Input name="multiplierArmourBreak" number="${amount}" />`);
      for (const decoded of [xmlToBuild(xml), importBuildFromCode(encodeBuildToPobCode(build)).build]) {
        expect(decoded.game).toBe('poe2');
        expect(decoded.config.rawInputs?.conditionEnemyArmourBroken).toBe(enabled);
        expect(decoded.config.rawInputs?.multiplierArmourBreak).toBe(amount);
      }
    }
  });

  it('round-trips custom PoE 1 & PoE 2 enemy resists, armour, and evasion losslessly (including 0 and negative values)', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      const base = game === 'poe1' ? createSamplePoe1Build() : createSamplePoe2Build();
      const customBuild = {
        ...base,
        config: {
          ...base.config,
          enemyLevel: game === 'poe1' ? 85 : 83,
          enemyIsBoss: 'Pinnacle' as const,
          enemyFireResist: -15,
          enemyColdResist: 0,
          enemyLightningResist: 75,
          enemyChaosResist: 42,
          enemyArmour: 12345,
          enemyEvasion: 0,
        },
      };

      const xml = buildToPobXml(customBuild);
      expect(xml).toContain('<Input name="enemyFireResist" number="-15" />');
      expect(xml).toContain('<Input name="enemyColdResist" number="0" />');
      expect(xml).toContain('<Input name="enemyLightningResist" number="75" />');
      expect(xml).toContain('<Input name="enemyChaosResist" number="42" />');
      expect(xml).toContain('<Input name="enemyArmour" number="12345" />');
      expect(xml).toContain('<Input name="enemyEvasion" number="0" />');

      const code = encodeBuildToPobCode(customBuild);
      const decoded = importBuildFromCode(code).build;
      expect(decoded.config.enemyLevel).toBe(customBuild.config.enemyLevel);
      expect(decoded.config.enemyIsBoss).toBe('Pinnacle');
      expect(decoded.config.enemyFireResist).toBe(-15);
      expect(decoded.config.enemyColdResist).toBe(0);
      expect(decoded.config.enemyLightningResist).toBe(75);
      expect(decoded.config.enemyChaosResist).toBe(42);
      expect(decoded.config.enemyArmour).toBe(12345);
      expect(decoded.config.enemyEvasion).toBe(0);
    }
  });

  it('omits redundant default enemy defense inputs while round-tripping Boss presets identically for PoE 1 & PoE 2', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      for (const boss of ['None', 'Guardian', 'Pinnacle'] as const) {
        const base = game === 'poe1' ? createSamplePoe1Build() : createSamplePoe2Build();
        const enemyLevel = game === 'poe1' ? 84 : 82;
        const defaults = resolveDefaultEnemyDefences(game, boss, enemyLevel);
        const build = {
          ...base,
          config: {
            ...base.config,
            enemyLevel,
            enemyIsBoss: boss,
            ...defaults,
          },
        };

        const xml = buildToPobXml(build);
        expect(xml).not.toContain('name="enemyFireResist"');
        expect(xml).not.toContain('name="enemyArmour"');
        expect(xml).not.toContain('name="enemyEvasion"');

        const decoded = importBuildFromCode(encodeBuildToPobCode(build)).build;
        expect(decoded.config.enemyIsBoss).toBe(boss);
        expect(decoded.config.enemyFireResist).toBe(defaults.enemyFireResist);
        expect(decoded.config.enemyColdResist).toBe(defaults.enemyColdResist);
        expect(decoded.config.enemyLightningResist).toBe(defaults.enemyLightningResist);
        expect(decoded.config.enemyChaosResist).toBe(defaults.enemyChaosResist);
        expect(decoded.config.enemyArmour).toBe(defaults.enemyArmour);
        expect(decoded.config.enemyEvasion).toBe(defaults.enemyEvasion);
      }
    }
  });

  it('preserves independent elemental resist defaults when XML overrides only one element', () => {
    const decoded = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" className="Witch" ascendClassName="Elementalist" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec treeVersion="3_30" nodes="" /></Tree>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="None" />
    <Input name="enemyFireResist" number="65" />
  </ConfigSet></Config>
</PathOfBuilding>`);

    expect(decoded.config.enemyFireResist).toBe(65);
    expect(decoded.config.enemyColdResist).toBe(0);
    expect(decoded.config.enemyLightningResist).toBe(0);
    expect(decoded.config.enemyChaosResist).toBe(0);
    expect(decoded.config.enemyArmour).toBe(44591);
    expect(decoded.config.enemyEvasion).toBe(8388);
  });

  it('exports PoE 1 desktop-compatible Pantheon major god (TheBrineKing), ascendClassId, shock config keys, and Timeless Jewel Radius: Large', () => {
    const base = createSamplePoe1Build();
    const build = {
      ...base,
      classId: 'Ranger',
      ascendancyId: 'Deadeye',
      items: {
        ...base.items,
        j_lp: {
          id: 'j_lp',
          name: 'Lethal Pride',
          baseName: 'Timeless Jewel',
          rarity: 'UNIQUE' as const,
          slotType: 'Any' as const,
          quality: 0,
          implicits: [],
          explicits: ['Commanded leadership over 15749 warriors under Akoya', 'Passives in radius are Conquered by the Karui'],
        },
      },
      tree: {
        ...base.tree,
        socketedJewels: { 60735: 'j_lp' },
      },
      config: {
        ...base.config,
        pantheonMajor: 'BrineKing' as const,
        pantheonMinor: 'Abberath' as const,
        enemyShocked: true,
        shockValue: 0,
      },
    };

    const xml = buildToPobXml(build);
    expect(xml).toContain('pantheonMajorGod" string="TheBrineKing"');
    expect(xml).toContain('ascendClassId="2"');
    expect(xml).toContain('name="conditionEnemyShocked" boolean="true"');
    expect(xml).not.toContain('name="conditionShockEffect"');
    expect(xml).toContain('Lethal Pride\nTimeless Jewel\nRadius: Large');

    // Non-BrineKing major gods must remain unprefixed (`Arakaali`, `Solaris`, `Lunaris`).
    const arakaaliXml = buildToPobXml({ ...build, config: { ...build.config, pantheonMajor: 'Arakaali' } });
    expect(arakaaliXml).toContain('pantheonMajorGod" string="Arakaali"');

    // Round-trip back to Build preserves canonical WebPoB internal fields.
    const roundTripped = xmlToBuild(xml);
    expect(roundTripped.config.pantheonMajor).toBe('BrineKing');
    expect(roundTripped.config.enemyShocked).toBe(true);
    expect(roundTripped.config.shockValue).toBe(0);
    expect(roundTripped.ascendancyId).toBe('Deadeye');
  });

  it('round-trips non-default PoE 1 resistancePenalty (0, -30) and omits default -60', () => {
    const base = createSamplePoe1Build();
    for (const penalty of [0, -30] as const) {
      const custom = {
        ...base,
        config: {
          ...base.config,
          rawInputs: { ...(base.config.rawInputs ?? {}), resistancePenalty: penalty },
        },
      };
      const xml = buildToPobXml(custom);
      expect(xml).toContain(`<Input name="resistancePenalty" number="${penalty}" />`);
      const decoded = importBuildFromCode(encodeBuildToPobCode(custom)).build;
      expect(decoded.config.rawInputs?.resistancePenalty).toBe(penalty);
    }

    const defaultXml = buildToPobXml({
      ...base,
      config: {
        ...base.config,
        rawInputs: { ...(base.config.rawInputs ?? {}), resistancePenalty: -60 },
      },
    });
    expect(defaultXml).not.toContain('name="resistancePenalty"');
  });

  it('imports and exports PoE 1 Pantheon gods on <Build> (including Yugul & Ryslatha) without requiring <ConfigSet> inputs', () => {
    for (const minor of ['Yugul', 'Ryslatha', 'Tukohama'] as const) {
      const xmlIn = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="90" targetVersion="3_0" className="Witch" ascendClassName="None" pantheonMajorGod="TheBrineKing" pantheonMinorGod="${minor}" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec treeVersion="3_30" nodes="54447" /></Tree>
  <Config activeConfigSet="1"><ConfigSet id="1" /></Config>
</PathOfBuilding>`;
      const decoded = xmlToBuild(xmlIn);
      expect(decoded.config.pantheonMajor).toBe('BrineKing');
      expect(decoded.config.pantheonMinor).toBe(minor);

      const exportedXml = buildToPobXml(decoded);
      expect(exportedXml).toContain('pantheonMajorGod="TheBrineKing"');
      expect(exportedXml).toContain(`pantheonMinorGod="${minor}"`);
      const roundTripped = importBuildFromCode(encodeBuildToPobCode(decoded)).build;
      expect(roundTripped.config.pantheonMajor).toBe('BrineKing');
      expect(roundTripped.config.pantheonMinor).toBe(minor);
    }
  });

  it('losslessly round-trips arbitrary non-whitelisted PoB rawInputs without duplicate <Input> tags while keeping canonical BuildConfig authoritative', () => {
    const base = createSamplePoe1Build();
    const withRawInputs = {
      ...base,
      config: {
        ...base.config,
        enemyShocked: true,
        shockValue: 25,
        rawInputs: {
          conditionKilledRecently: true,
          multiplierNearbyEnemies: 3,
          bannerPlanted: true,
          conditionStationary: true,
          multiplierStationarySeconds: 3,
          enemyMultiplierEnemyPresenceSeconds: 4,
          customStringOption: 'PermaBuff',
          // Stale canonical & internal keys must NOT duplicate or leak
          conditionEnemyShocked: false,
          __internalMarker: true,
          spectreIds: 'Metadata/Monsters/Test',
          selfCurseCount: 2,
        },
      },
    };
    const xml = buildToPobXml(withRawInputs);
    // Zero duplicate `<Input name="...">` entries
    const inputNames = Array.from(xml.matchAll(/<Input\s+name="([^"]+)"/g), (m) => m[1]!);
    expect(new Set(inputNames).size).toBe(inputNames.length);
    // Internal keys never leak into `<ConfigSet>`
    expect(xml).not.toContain('__internalMarker');
    expect(xml).not.toContain('name="spectreIds"');
    expect(xml).not.toContain('name="selfCurseCount"');
    // Canonical field (`enemyShocked = true`) overrides stale `rawInputs.conditionEnemyShocked = false`
    expect(xml).toContain('<Input name="conditionEnemyShocked" boolean="true" />');
    // Numeric stationary collapses cleanly back to PoB 1 `<Input name="conditionStationary" number="3" />`
    expect(xml).toContain('<Input name="conditionStationary" number="3" />');
    expect(xml).not.toContain('name="multiplierStationarySeconds"');

    const decoded = importBuildFromCode(encodeBuildToPobCode(withRawInputs)).build;
    expect(decoded.config.enemyShocked).toBe(true);
    expect(decoded.config.shockValue).toBe(25);
    expect(decoded.config.rawInputs?.conditionKilledRecently).toBe(true);
    expect(decoded.config.rawInputs?.multiplierNearbyEnemies).toBe(3);
    expect(decoded.config.rawInputs?.bannerPlanted).toBe(true);
    expect(decoded.config.rawInputs?.conditionStationary).toBe(true);
    expect(decoded.config.rawInputs?.multiplierStationarySeconds).toBe(3);
    expect(decoded.config.rawInputs?.enemyMultiplierEnemyPresenceSeconds).toBe(4);
    expect(decoded.config.rawInputs?.customStringOption).toBe('PermaBuff');
  });

  it('detects PoE 2 XML for new 1.0 Duelist/Shadow ascendancies and treeVersion 1_0 without PathOfBuilding2 tag', () => {
    for (const attrs of [
      'className="Duelist" ascendClassName="Master at Arms" level="90"',
      'className="Duelist" ascendClassName="Knight" level="90"',
      'className="Shadow" ascendClassName="Infiltrator" level="90"',
    ]) {
      const xml = `<PathOfBuilding><Build ${attrs} /><Tree activeSpec="1"><Spec treeVersion="1_0" nodes="" /></Tree><Skills /><Items /></PathOfBuilding>`;
      const decoded = importBuildFromCode(xml).build;
      expect(decoded.game, attrs).toBe('poe2');
    }
  });
});

function allocationOrderBuild(game: GameId): Build {
  const build = game === 'poe1' ? createSamplePoe1Build() : createSamplePoe2Build();
  const version = game === 'poe1' ? '3_30' : '1_0';
  // Use shipped IDs without registering/hydrating a tree: these tests also exercise cold URL imports.
  const payload = JSON.parse(readFileSync(new URL(
    `../../../apps/web/public/data/${game}-tree-${version}.json`, import.meta.url,
  ), 'utf8')) as { nodes: Array<{ id: number; k: string; asc?: string; st?: string[] }> };
  const primary = payload.nodes.filter(n => !n.asc && n.k === 's').slice(0, 5).map(n => n.id);
  const ascName = game === 'poe1' ? 'Elementalist' : 'Stormweaver';
  const asc = payload.nodes.filter(n => n.asc === ascName && n.st?.length).slice(0, 2).map(n => n.id);
  const bloodline = game === 'poe1'
    ? payload.nodes.filter(n => n.asc === 'bloodline_aul' && n.st?.length).slice(0, 2).map(n => n.id) : [];
  expect(primary).toHaveLength(5);
  expect(asc).toHaveLength(2);
  if (game === 'poe1') expect(bloodline).toHaveLength(2);
  build.classId = game === 'poe1' ? 'Witch' : 'Sorceress';
  build.ascendancyId = ascName;
  build.treeSpecs = undefined;
  build.activeTreeSpecIndex = undefined;
  build.tree = {
    title: 'Allocation order', treeVersion: version, masteryEffects: {},
    allocatedNodeIds: [...(game === 'poe1' ? primary : primary.slice(0, 2)), ...asc, ...bloodline],
    weaponSet1NodeIds: game === 'poe2' ? [primary[2]!, primary[4]!] : [],
    weaponSet2NodeIds: game === 'poe2' ? [primary[3]!] : [],
    ...(game === 'poe1' ? { clusterNodeIds: [65536, 65537], secondaryAscendancyId: 'bloodline_aul' } : {}),
    allocationOrder: game === 'poe1'
      ? [primary[1]!, primary[0]!, 65537, ...primary.slice(2), 65536]
      : [primary[1]!, primary[2]!, primary[3]!, primary[0]!, primary[4]!],
    ascendancyAllocationOrder: game === 'poe1'
      ? [asc[1]!, bloodline[1]!, asc[0]!, bloodline[0]!] : [asc[1]!, asc[0]!],
  };
  return build;
}

function roundTrips(build: Build): Build[] {
  const xml = buildToPobXml(build);
  const shareUrl = new URL(`https://example.test/#pob=${encodeBuildToPobCode(build)}`);
  // The frontend takes the #pob= payload and passes it to the public codec entrypoint.
  return [xmlToBuild(xml), importBuildFromCode(shareUrl.hash.slice('#pob='.length)).build];
}

function expectOrders(actual: TreeSpec, expected: TreeSpec): void {
  expect(actual.allocationOrder).toEqual(expected.allocationOrder);
  expect(actual.ascendancyAllocationOrder).toEqual(expected.ascendancyAllocationOrder);
  if (!expected.allocationOrder) expect(actual).not.toHaveProperty('allocationOrder');
  if (!expected.ascendancyAllocationOrder) expect(actual).not.toHaveProperty('ascendancyAllocationOrder');
}

describe('passive allocation order XML and #pob= share-code round-trips', () => {
  it.each(['poe1', 'poe2'] as const)('preserves exact %s order before official tree hydration', game => {
    const build = allocationOrderBuild(game);
    const coldTree = getTreeForGame(game, build.tree.treeVersion);
    expect(Object.keys(coldTree.nodes).length).toBeLessThan(500);
    expect(build.tree.allocationOrder!.some(id => !coldTree.nodes[id])).toBe(true);
    const xml = buildToPobXml(build);
    expect(xml).toContain(` webpobAllocationOrder="${build.tree.allocationOrder!.join(',')}"`);
    expect(xml).toContain(` webpobAscendancyOrder="${build.tree.ascendancyAllocationOrder!.join(',')}"`);
    for (const decoded of roundTrips(build)) {
      expect(decoded.game).toBe(game);
      expectOrders(decoded.tree, build.tree);
      expect(decoded.tree.weaponSet1NodeIds).toEqual(build.tree.weaponSet1NodeIds);
      expect(decoded.tree.weaponSet2NodeIds).toEqual(build.tree.weaponSet2NodeIds);
      if (game === 'poe1') {
        expect(decoded.tree.clusterNodeIds).toEqual([65536, 65537]);
        expect(decoded.tree.secondaryAscendancyId).toBe('bloodline_aul');
      }
    }
  });

  it.each(['poe1', 'poe2'] as const)('round-trips %s metadata on both self-closing and socket-containing Specs', game => {
    const build = allocationOrderBuild(game);
    build.tree.allocatedNodeIds.push(...build.tree.weaponSet1NodeIds, ...build.tree.weaponSet2NodeIds);
    build.tree.weaponSet1NodeIds = [];
    build.tree.weaponSet2NodeIds = [];
    const selfClosingXml = buildToPobXml(build);
    expect(selfClosingXml).toMatch(/<Spec\b[^>]*webpobAllocationOrder="[^"]+" webpobAscendancyOrder="[^"]+" \/>/);
    for (const decoded of roundTrips(build)) expectOrders(decoded.tree, build.tree);

    build.items = { ...build.items, order_jewel: {
      id: 'order_jewel', name: 'Order Jewel', baseName: 'Cobalt Jewel', rarity: 'RARE',
      slotType: 'Any', quality: 0, implicits: [], explicits: ['+10 to Intelligence'],
    } };
    build.tree.socketedJewels = { 60735: 'order_jewel' };
    const expandedXml = buildToPobXml(build);
    expect(expandedXml).toMatch(/<Spec\b[^>]*webpobAllocationOrder="[^"]+" webpobAscendancyOrder="[^"]+">\s*<Sockets>/);
    expect(expandedXml).toContain('</Sockets>');
    expect(expandedXml).toContain('</Spec>');
    for (const decoded of roundTrips(build)) {
      expectOrders(decoded.tree, build.tree);
      expect(decoded.tree.socketedJewels?.[60735]).toBeTruthy();
    }
  });

  it.each(['poe1', 'poe2'] as const)('keeps %s multi-spec orders independent with either active index', game => {
    for (const secondHasOrder of [false, true]) {
      for (const activeIndex of [0, 1]) {
        const build = allocationOrderBuild(game);
        const first = build.tree;
        const second: TreeSpec = { ...first, title: 'Second spec',
          allocationOrder: secondHasOrder ? [...first.allocationOrder!].reverse() : undefined,
          ascendancyAllocationOrder: secondHasOrder ? [...first.ascendancyAllocationOrder!].reverse() : undefined,
        };
        build.treeSpecs = [first, second];
        build.activeTreeSpecIndex = activeIndex;
        build.tree = build.treeSpecs[activeIndex]!;
        for (const decoded of roundTrips(build)) {
          expect(decoded.treeSpecs).toHaveLength(2);
          expect(decoded.activeTreeSpecIndex).toBe(activeIndex);
          expectOrders(decoded.treeSpecs![0]!, first);
          expectOrders(decoded.treeSpecs![1]!, second);
          expectOrders(decoded.tree, build.tree);
        }
      }
    }
  });

  it.each(['poe1', 'poe2'] as const)('preserves either %s order field when the other is absent', game => {
    for (const absent of ['allocationOrder', 'ascendancyAllocationOrder'] as const) {
      const build = allocationOrderBuild(game);
      delete build.tree[absent];
      const xml = buildToPobXml(build);
      expect(xml).not.toContain(absent === 'allocationOrder' ? 'webpobAllocationOrder' : 'webpobAscendancyOrder');
      expect(xml).toContain(absent === 'allocationOrder' ? 'webpobAscendancyOrder' : 'webpobAllocationOrder');
      for (const decoded of roundTrips(build)) expectOrders(decoded.tree, build.tree);
    }
  });

  it.each(['poe1', 'poe2'] as const)('sanitizes invalid %s encode lists without mutating their source', game => {
    const build = allocationOrderBuild(game);
    const expected: TreeSpec = { ...build.tree };
    const dirty = (ids: number[]) => [0, ids[0]!, ids[0]!, -1, 1.25, NaN, Infinity,
      Number.MAX_SAFE_INTEGER + 1, 999999, ...ids.slice(1)];
    build.tree = { ...build.tree, allocationOrder: dirty(build.tree.allocationOrder!),
      ascendancyAllocationOrder: dirty(build.tree.ascendancyAllocationOrder!) };
    const original = structuredClone(build.tree);
    for (const decoded of roundTrips(build)) expectOrders(decoded.tree, expected);
    expect(build.tree).toEqual(original);
  });

  it.each(['poe1', 'poe2'] as const)('strips invalid %s XML tokens and retains allocated rank order', game => {
    const build = allocationOrderBuild(game);
    const dirty = (ids: number[]) => `, ,0,-1,1.25,NaN,Infinity,9007199254740992,999999,` +
      `${ids[0]}junk,0x${ids[0]!.toString(16)},${ids[0]}e0, ${ids[0]} ,${ids[0]},${ids.slice(1).join(',')},`;
    const xml = buildToPobXml(build)
      .replace(/webpobAllocationOrder="[^"]*"/, `webpobAllocationOrder="${dirty(build.tree.allocationOrder!)}"`)
      .replace(/webpobAscendancyOrder="[^"]*"/, `webpobAscendancyOrder="${dirty(build.tree.ascendancyAllocationOrder!)}"`);
    const decoded = xmlToBuild(xml);
    expectOrders(decoded.tree, build.tree);
    expectOrders(importBuildFromCode(encodeBuildToPobCode(decoded)).build.tree, build.tree);
  });

  it.each(['poe1', 'poe2'] as const)('omits %s metadata keys and attributes when both lists sanitize to empty', game => {
    const build = allocationOrderBuild(game);
    build.tree.allocationOrder = undefined;
    build.tree.ascendancyAllocationOrder = undefined;
    const legacyXml = buildToPobXml(build);
    for (const raw of ['', ' , , ', '0,-1,1.5,NaN,999999,9007199254740992']) {
      const xml = legacyXml.replace(/(<Spec\b)/, `$1 webpobAllocationOrder="${raw}" webpobAscendancyOrder="${raw}"`);
      const decoded = xmlToBuild(xml);
      expectOrders(decoded.tree, build.tree);
    }
    for (const ids of [[], [0, -1, 999999, NaN]]) {
      build.tree.allocationOrder = ids;
      build.tree.ascendancyAllocationOrder = ids;
      expect(buildToPobXml(build)).toBe(legacyXml);
    }
  });

  it.each(['poe1', 'poe2'] as const)('preserves legacy %s XML bytes and whitespace when order metadata is absent', game => {
    const build = allocationOrderBuild(game);
    const orderedXml = buildToPobXml(build);
    delete build.tree.allocationOrder;
    delete build.tree.ascendancyAllocationOrder;
    const legacyXml = buildToPobXml(build);
    expect(legacyXml).not.toContain('webpobAllocationOrder');
    expect(legacyXml).not.toContain('webpobAscendancyOrder');
    expect(legacyXml).toBe(orderedXml.replace(/ webpob(?:AllocationOrder|AscendancyOrder)="[^"]*"/g, ''));
    for (const decoded of roundTrips(build)) expectOrders(decoded.tree, build.tree);

    // Pin the original self-closing Spec spelling, including exactly one space before />.
    build.tree = { title: 'Legacy', treeVersion: game === 'poe1' ? '3_30' : '1_0',
      allocatedNodeIds: [54447], weaponSet1NodeIds: [], weaponSet2NodeIds: [], masteryEffects: {} };
    const line = buildToPobXml(build).split('\n').find(value => value.includes('<Spec '));
    if (game === 'poe1') {
      expect(line).toBe('    <Spec title="Legacy" treeVersion="3_30" classId="3" ascendClassId="2" nodes="54447" />');
    } else {
      expect(line).toBe('    <Spec title="Legacy" treeVersion="1_0" classId="7" ascendClassId="1" classInternalId="7" ascendancyInternalId="Sorceress1" nodes="54447" weaponSet1Nodes="" weaponSet2Nodes="" />');
    }
  });
});

describe('native Weapon Set III codec regressions', () => {
  it('exports additive Set III node overrides only while Set III is active', () => {
    const build = createSamplePoe2Build();
    const tree = getTreeForGame('poe2', build.tree.treeVersion);
    const node = Object.values(tree.nodes).find(candidate => candidate.stats.length > 0)!;
    expect(node).toBeDefined();
    build.treeSpecs = undefined;
    build.tree.allocatedNodeIds = [node.id];
    build.tree.weaponSet1NodeIds = [];
    build.tree.weaponSet2NodeIds = [];
    build.tree.weaponSet3NodeIds = [node.id];
    build.tree.nodeOverrides = { [node.id]: { stats: [...node.stats, '+17 to maximum Life'] } };
    for (const active of [1, 2, 3] as const) {
      build.activeWeaponSet = active;
      expect(buildToPobXml(build).includes(`# [WebPoB:NodeOverride:${node.id}:1]`)).toBe(active === 3);
    }
  });

  it.each(['weaponSet2Nodes="51002"', 'weaponSet3Nodes="51003"', 'child'])('detects PoE 2 from %s alone', marker => {
    const spec = marker === 'child' ? '<Spec nodes="51003"><WeaponSet3 nodes="51003" /></Spec>'
      : `<Spec nodes="51002,51003" ${marker} />`;
    const build = xmlToBuild(`<PathOfBuilding><Build className="Witch" /><Tree>${spec}</Tree></PathOfBuilding>`);
    expect(build.game).toBe('poe2');
    if (marker !== 'weaponSet2Nodes="51002"') {
      expect(build.tree.weaponSet3NodeIds).toEqual([51003]);
      expect(build.tree.allocatedNodeIds).not.toContain(51003);
    }
  });

  it('preserves Set III allocation order through XML and compressed share codes', () => {
    const build = allocationOrderBuild('poe2');
    build.tree.weaponSet3NodeIds = build.tree.weaponSet2NodeIds;
    build.tree.weaponSet2NodeIds = [];
    build.activeWeaponSet = 3;
    for (const decoded of roundTrips(build)) {
      expect(decoded.activeWeaponSet).toBe(3);
      expect(decoded.tree.weaponSet3NodeIds).toEqual(build.tree.weaponSet3NodeIds);
      expectOrders(decoded.tree, build.tree);
    }
  });

  it('exports unspecified PoE 2 skill sets as explicitly unrestricted across all three sets', () => {
    const build = createSamplePoe2Build();
    build.skillSets = undefined;
    for (const group of build.skills) group.weaponSets = undefined;
    const xml = buildToPobXml(build);
    expect(xml).toContain('weaponSets="1,2,3"');
    expect(xml).toContain('set1="true" set2="true" set3="true"');
    expect(xmlToBuild(xml).skills.every(group => group.weaponSets?.join(',') === '1,2,3')).toBe(true);
  });
});

describe('PoE 2 legacy Warband XML inference', () => {
  const version = '1_0_legacy_warband';
  beforeAll(() => registerTreeData({
    ...hydrateCompactTree(JSON.parse(readFileSync(new URL('../../../apps/web/public/data/poe2-tree-1_0.json', import.meta.url), 'utf8'))),
    version,
  }));
  const legacyXml = (nodes: number[], attributes = '', overrides = '') => `<PathOfBuilding2>
    <Build className="Duelist" ascendClassName="Master at Arms" />
    <Tree><Spec treeVersion="${version}" nodes="${nodes.join(',')}" ${attributes}>${overrides}</Spec></Tree>
    </PathOfBuilding2>`;

  it.each([[19007, 15234], [19993, 40578], [20051, 2349]])('restores effect %i from its allocated notable', (effectId, notable) => {
    const build = xmlToBuild(legacyXml([635, notable]));
    expect(build.tree.masteryEffects[635]).toBe(String(effectId));
    expect(build.tree.allocatedNodeIds).toContain(notable);
  });

  it.each(['weaponSet1Nodes', 'weaponSet2Nodes', 'weaponSet3Nodes'])('includes %s allocations when inferring', attribute => {
    const build = xmlToBuild(legacyXml([635], `${attribute}="2349"`));
    expect(build.tree.masteryEffects[635]).toBe('20051');
  });

  it.each([
    ['masteryEffects="{635,19007}"', ''],
    ['webpobVariantEffects="{635,19007}"', ''],
    ['', '<Overrides><VariantOverride nodeId="635" effectId="19007" /></Overrides>'],
  ])('prefers explicit XML choices over conflicting branch allocations', (attributes, overrides) => {
    expect(xmlToBuild(legacyXml([635, 2349], attributes, overrides)).tree.masteryEffects[635]).toBe('19007');
  });

  it.each([[635, 2349, 40578], [2349], [635, 65349]])('does not infer ambiguous or unsupported allocations %j', (...nodes) => {
    expect(xmlToBuild(legacyXml(nodes)).tree.masteryEffects[635]).toBeUndefined();
  });
});

describe('PoE 2 Forgemark source tags', () => {
  it('fills missing mark fields when an older item already has structured crafting flags', () => {
    const build = createSamplePoe2Build();
    const line = '+30 to maximum Life';
    build.items.ring = {
      id: 'ring', name: 'Audit Loop', baseName: 'Gold Ring', rarity: 'RARE', slotType: 'Ring 1',
      quality: 0, implicits: [], explicits: [line],
      modLines: [{ bucket: 'explicit', line, fractured: true }],
      rawText: `{fractured}{forgemark:ConquerorsReforgeJewelleryModTier}{forgemarkside:P}${line}`,
    };
    build.equipped['Ring 1'] = 'ring';
    const restored = xmlToBuild(buildToPobXml(build));
    expect(restored.items[restored.equipped['Ring 1']!]!.modLines).toMatchObject([{
      line, fractured: true, forgemarkId: 'ConquerorsReforgeJewelleryModTier', forgemarkSide: 'P',
    }]);
  });

  it('recovers raw tags on the correct occurrence and emits each tag once on subsequent shares', () => {
    const build = createSamplePoe2Build();
    const line = 'Has an unrevealed Bloodmark';
    const tags = '{forgemark:ConquerorsReforgeMaraketh}{forgemarkside:P}';
    build.items.ring = {
      id: 'ring', name: 'Audit Loop', baseName: 'Gold Ring', rarity: 'RARE', slotType: 'Ring 1',
      quality: 0, implicits: [], explicits: [line, line],
      rawText: [
        'Rarity: RARE', 'Audit Loop', 'Gold Ring', 'Implicits: 0', line,
        `{ForgeMark:ConquerorsReforgeMaraketh}{ForgeMarkSide:p}${tags}${line}`,
      ].join('\n'),
    };
    build.equipped['Ring 1'] = 'ring';
    const first = decodePobCodeToXml(encodeBuildToPobCode(build));
    const second = decodePobCodeToXml(encodeBuildToPobCode(xmlToBuild(first)));
    for (const xml of [first, second]) {
      expect(xml.split('\n').filter(l => l.includes(line)).map(l => l.trim())).toEqual([line, tags + line]);
    }
  });
});

describe('recoverItemModSourceTagQueues PoE 2 1.0 CN tags', () => {
  it('recovers {desecrated} and {fractured} from 渎灵 and 破溃 tags in both full-width and half-width parens', async () => {
    const { recoverItemModSourceTagQueues } = await import('./pobCode.js');
    const rawText = [
      'Rarity: Rare',
      'Test Ring',
      'Ruby Ring',
      'Implicits: 0',
      '+30 to maximum Life（破溃）',
      '+20 to Strength (渎灵)',
    ].join('\n');
    const queues = recoverItemModSourceTagQueues(
      {
        id: 'cn-1-0-tags',
        name: 'Test Ring',
        baseName: 'Ruby Ring',
        rarity: 'RARE',
        slotType: 'Ring 1',
        quality: 0,
        implicits: [],
        explicits: ['+30 to maximum Life', '+20 to Strength'],
        rawText,
      },
      'poe2',
    );
    expect(queues.get('+30 to maximum life')).toEqual(['{fractured}']);
    expect(queues.get('+20 to strength')).toEqual(['{desecrated}']);
  });

  it('ignores spoofed WebPoBPlanner inside Party, Notes comments, or Notes CDATA and truncates tags atomically on share-code round-trip', () => {
    const xml = `<PathOfBuilding2>
      <Build level="90" className="Witch" ascendClassName="Stormweaver" />
      <Tree><Spec treeVersion="1_0" nodes="" /></Tree>
      <Party><Member name="A > B"/><WebPoBPlanner version="1" name="NestedFake" /></Party>
      <Extension label="A /> B"><WebPoBPlanner version="1" name="AttrSlashFake" /></Extension>
      <Notes><!-- </Notes><WebPoBPlanner version="1" name="CommentFake" /> --><![CDATA[<WebPoBPlanner version="1" name="CdataFake"><Description>Spoofed</Description></WebPoBPlanner>]]></Notes>
      <WebPoBPlanner version="1" name="Real" author="Author">
        <Description><![CDATA[<gold>{Real overview & notes}]]><!-- inline comment --><?pi ignored?></Description>
        <?info <Description>Other</Description>?>
        <SlotNote slot="Helmet" mode="append"><![CDATA[<red>{【必选】}]]><!-- drop me -->优先抗性</SlotNote>
      </WebPoBPlanner>
    </PathOfBuilding2>`;
    const parsed = xmlToBuild(xml);
    expect(parsed.poe2Planner).toEqual({
      name: 'Real',
      author: 'Author',
      description: '<gold>{Real overview & notes}',
      slotNotes: {
        Helmet: { text: '<red>{【必选】}优先抗性', mode: 'append' },
      },
    });
    // Verify emoji and tag-boundary truncation through share code round-trip produces zero U+FFFD or literal <gold>.
    const build = createSamplePoe2Build();
    build.poe2Planner = {
      name: `${'x'.repeat(159)}🔥`,
      description: `${'d'.repeat(3994)}<gold>{X}`,
      slotNotes: {
        Helmet: { text: `${'s'.repeat(7994)}<gold>{X}` },
        Boots: { text: `${'b'.repeat(7999)}🔥` },
      },
    };
    const code = encodeBuildToPobCode(build);
    const decoded = importBuildFromCode(code).build;
    expect(decoded.poe2Planner?.name).toBe('x'.repeat(159));
    expect(decoded.poe2Planner?.description).toBe('d'.repeat(3994));
    expect(decoded.poe2Planner?.slotNotes?.Helmet?.text).toBe('s'.repeat(7994));
    expect(decoded.poe2Planner?.slotNotes?.Boots?.text).toBe('b'.repeat(7999));
    expect(JSON.stringify(decoded.poe2Planner)).not.toContain('\uFFFD');
    expect(JSON.stringify(decoded.poe2Planner)).not.toContain('<gold>');
  });

  it('handles single-quoted planner attributes, underscore/colon wrappers, nested Description tags, and linear-time malformed input', () => {
    const singleQuoted = xmlToBuild(`<PathOfBuilding2>
      <Build/>
      <WebPoBPlanner name='A /> B'><SlotNote slot='Helmet'>keep</SlotNote></WebPoBPlanner>
    </PathOfBuilding2>`);
    expect(singleQuoted.poe2Planner).toEqual({
      name: 'A /> B',
      slotNotes: { Helmet: { text: 'keep' } },
    });

    const singleQuoteSpoof = xmlToBuild(`<PathOfBuilding2>
      <Build/>
      <WebPoBPlanner name="Real" hint='name="Fake"'/>
    </PathOfBuilding2>`);
    expect(singleQuoteSpoof.poe2Planner).toEqual({ name: 'Real' });

    const underscoreWrapper = xmlToBuild(`<PathOfBuilding2>
      <Build/>
      <_Ext><WebPoBPlanner name="Fake"/></_Ext>
      <:ns.wrap><WebPoBPlanner name="Fake2"/></:ns.wrap>
      <WebPoBPlanner name="Real"/>
    </PathOfBuilding2>`);
    expect(underscoreWrapper.poe2Planner).toEqual({ name: 'Real' });

    const nestedDescription = xmlToBuild(`<PathOfBuilding2>
      <Build/>
      <WebPoBPlanner>
        <Description><Description>x</Description><SlotNote slot="Helmet">Fake</SlotNote></Description>
        <SlotNote slot="Boots">Real</SlotNote>
      </WebPoBPlanner>
    </PathOfBuilding2>`);
    expect(nestedDescription.poe2Planner?.slotNotes).toEqual({
      Boots: { text: 'Real' },
    });

    const startMs = performance.now();
    const malformed = xmlToBuild('<PathOfBuilding2><Build/>' + '<A '.repeat(8_000));
    const elapsedMs = performance.now() - startMs;
    expect(malformed.poe2Planner).toBeUndefined();
    expect(elapsedMs).toBeLessThan(200);
  });

  it('tracks full XML 1.0 NameStartChar/NameChar wrappers and quote-aware headers across PoE 1 and PoE 2', () => {
    // XML 1.0 NameChar middle dot (U+00B7), combining accent (U+0301), and astral NameStartChar (U+10000)
    const xml10Wrappers = xmlToBuild(`<PathOfBuilding2>
      <Build level="90" title='A > B'/>
      <A·B><WebPoBPlanner name="FakeDot"/></A·B>
      <A\u0301><WebPoBPlanner name="FakeCombining"/></A\u0301>
      <𐀀><WebPoBPlanner name="FakeAstral"/></𐀀>
      <WebPoBPlanner name="Real">
        <A·B><SlotNote slot="Helmet">NestedFake</SlotNote></A·B>
        <SlotNote slot="Boots">RealBoots</SlotNote>
      </WebPoBPlanner>
      <Tree>
        <Spec title='Spec > 1' treeVersion="1_0" nodes="1,2"><Sockets/></Spec>
      </Tree>
    </PathOfBuilding2>`);
    expect(xml10Wrappers.level).toBe(90);
    expect(xml10Wrappers.poe2Planner).toEqual({
      name: 'Real',
      slotNotes: { Boots: { text: 'RealBoots' } },
    });
    expect(xml10Wrappers.tree.title).toBe('Spec > 1');

    // PoE 1 single-quoted '>' inside <Build>, paired <Spec>, <ItemSet>, <Skill>, and <ConfigSet>
    const poe1QuotedGt = xmlToBuild(`<PathOfBuilding>
      <Build level="95" className="Witch" title='A > B'/>
      <Tree activeSpec="1">
        <Spec title='Tier > 17' treeVersion="3_25" nodes="1,2"><Sockets/></Spec>
      </Tree>
      <Items activeItemSet="1">
        <ItemSet id="1" title='Gear > 1'/>
        <ItemSet id="2" title='Gear > 2'/>
      </Items>
      <Skills activeSkillSet="1">
        <SkillSet id="1" title='Skills > 1'>
          <Skill label='Main > DPS' enabled="true">
            <Gem nameSpec='Arc' level='20' quality='20' enabled='true'/>
          </Skill>
        </SkillSet>
        <SkillSet id="2" title='Skills > 2'/>
      </Skills>
      <Config activeConfigSet="1">
        <ConfigSet id="1" title='Boss > Map'>
          <Input name='enemyIsBoss' string='Pinnacle'/>
        </ConfigSet>
      </Config>
    </PathOfBuilding>`);
    expect(poe1QuotedGt.game).toBe('poe1');
    expect(poe1QuotedGt.level).toBe(95);
    expect(poe1QuotedGt.tree.title).toBe('Tier > 17');
    expect(poe1QuotedGt.itemSets?.[0]?.title).toBe('Gear > 1');
    expect(poe1QuotedGt.skillSets?.[0]?.title).toBe('Skills > 1');
    expect(poe1QuotedGt.skills[0]?.label).toBe('Main > DPS');
    expect(poe1QuotedGt.config.rawInputs?.enemyIsBoss).toBe('Pinnacle');

    // XML 1.0 S-only tag boundaries (U+1680 / U+FEFF are NameChar, not XML whitespace; U+00A0 is not XML S)
    // and linear-time rejection of unterminated closing tags repeating U+1680 / U+FEFF.
    const unicodeBoundary = xmlToBuild(`<PathOfBuilding2>
      <Build level="90"/>
      <A\u1680B><WebPoBPlanner name="FakeOgham"/></A\u1680B>
      <A\uFEFFB><WebPoBPlanner name="FakeBom"/></A\uFEFFB>
      <WebPoBPlanner\u00A0name="FakeNbsp"/>
      <WebPoBPlanner name="Real"/>
    </PathOfBuilding2>`);
    expect(unicodeBoundary.poe2Planner).toEqual({ name: 'Real' });

    const closeStart = performance.now();
    const malformedClose = xmlToBuild(
      `<PathOfBuilding2><Build/>${'</A' + '\u1680'.repeat(20_000)}${'</B' + '\uFEFF'.repeat(20_000)}`,
    );
    expect(malformedClose.poe2Planner).toBeUndefined();
    expect(performance.now() - closeStart).toBeLessThan(200);
  });
});

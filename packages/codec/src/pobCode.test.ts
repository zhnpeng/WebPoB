import { describe, expect, it } from 'vitest';
import {
  createSamplePoe1Build,
  createSamplePoe2Build,
  resolveDefaultEnemyDefences,
} from '@webpob/data';
import { buildToPobXml, encodeBuildToPobCode, importBuildFromCode, xmlToBuild } from './index.js';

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
    expect(decoded.config.enemyArmour).toBe(41326);
    expect(decoded.config.enemyEvasion).toBe(8120);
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

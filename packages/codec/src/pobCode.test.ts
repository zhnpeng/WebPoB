import { describe, expect, it } from 'vitest';
import {
  createSamplePoe1Build,
  createSamplePoe2Build,
  resolveDefaultEnemyDefences,
} from '@webpob/data';
import { buildToPobXml, encodeBuildToPobCode, importBuildFromCode, xmlToBuild } from './index.js';

describe('pobCode enemy defense config round-trip & upstream defaults', () => {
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
});

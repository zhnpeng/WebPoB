import fs from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag } from '@webpob/core';
import {
  clearOfficialPoe2SpectresForTest,
  createEmptyBuild,
  registerGemsData,
  registerPoe2SpectresData,
  type Poe2SpectresPayload,
} from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';
import { parseMaxrollPoe2Planner } from './maxrollPlannerImporter.js';
import { parseWeGamePoe2Build } from './wegameImporter.js';

const SYNTH_SPECTRE_ID = 'Metadata/Monsters/SyntheticV1/EmberReaverSpectre';
const SYNTH_BEAST_1 = 'Metadata/Monsters/SyntheticV1/CragstalkerBeast';
const SYNTH_BEAST_2 = 'Metadata/Monsters/SyntheticV1/BramblefangBoar';

const SYNTHETIC_PAYLOAD: Poe2SpectresPayload = {
  game: 'poe2',
  version: '1.0-codec-test',
  count: 4,
  monsters: [
    {
      id: SYNTH_SPECTRE_ID,
      en: 'Ember Reaver',
      zh: '余烬掠夺者',
      zhTw: '餘燼掠奪者',
      cat: 'Demon',
      sRes: 72,
      cRes: 38.4,
      life: 2.1,
      dmg: 2.2,
      atkTime: 1.25,
      crit: 7,
      res: [40, 0, 0, 0],
      skills: ['EmberReaverSlash'],
    },
    {
      id: SYNTH_BEAST_1,
      en: 'Cragstalker Hound',
      zh: '岩隙猎犬',
      zhTw: '岩隙獵犬',
      cat: 'Beast',
      sRes: 58,
      cRes: 33.5,
      life: 1.85,
      dmg: 1.9,
      atkTime: 1.1,
      crit: 9,
      res: [20, 20, 20, 0],
      skills: ['CragstalkerRend'],
    },
    {
      id: SYNTH_BEAST_2,
      en: 'Bramblefang Boar',
      zh: '荆牙野猪',
      zhTw: '荊牙野豬',
      cat: 'Beast',
      sRes: 64,
      cRes: 35.1,
      life: 2.0,
      dmg: 2.0,
      atkTime: 1.3,
      crit: 6,
      res: [10, 10, 10, 0],
      skills: ['CragstalkerRend'],
    },
    {
      id: 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre',
      en: 'Frost Wraith',
      zh: '寒霜怨灵',
      zhTw: '冰霜怨靈',
      cat: 'Undead',
      sRes: 59,
      cRes: 33.9,
      life: 1.5,
      dmg: 1.5,
      atkTime: 1.2,
      crit: 7,
      res: [0, 75, 0, 0],
      skills: ['EmberReaverSlash'],
    },
  ],
  skills: {
    EmberReaverSlash: {
      id: 'EmberReaverSlash',
      name: 'Ember Slash',
      castTime: 1.0,
      isAttack: true,
      skillTypes: ['Attack', 'Melee', 'Damage'],
      modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
      keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Hit,
    },
    CragstalkerRend: {
      id: 'CragstalkerRend',
      name: 'Cragstalker Rend',
      castTime: 1.0,
      isAttack: true,
      skillTypes: ['Attack', 'Melee', 'Damage'],
      modFlags: ModFlag.Attack | ModFlag.Melee | ModFlag.Hit,
      keywordFlags: KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Hit,
    },
  },
};

beforeAll(() => {
  registerGemsData(
    'poe2',
    JSON.parse(
      fs.readFileSync(new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8'),
    ),
  );
});

beforeEach(() => {
  registerPoe2SpectresData(SYNTHETIC_PAYLOAD);
});

afterEach(() => {
  clearOfficialPoe2SpectresForTest();
});

describe('PoE 2 Spectre & Companion XML codec round-trip', () => {
  it('merges <BeastCompanion> entries across multiple blocks and preserves banked companions on export', () => {
    const rawXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="Infernalist" mainSocketGroup="1" activeWeaponSet="1">
    <Spectre id="${SYNTH_SPECTRE_ID}" />
    <BeastCompanion id="${SYNTH_BEAST_1}" />
  </Build>
  <Spectres>
    <BeastCompanion id="${SYNTH_BEAST_2}" />
  </Spectres>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" nodes="" /></Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" label="Companion">
        <Gem gemId="poe2_summonbeast" nameSpec="Summon Beast" level="20" quality="0" enabled="true" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1" /></Items>
  <Config />
</PathOfBuilding2>`;

    const decoded = xmlToBuild(rawXml);
    expect(decoded.config.rawInputs?.spectreIds).toBe(SYNTH_SPECTRE_ID);
    expect(decoded.config.rawInputs?.beastCompanionIds).toBe(`${SYNTH_BEAST_1},${SYNTH_BEAST_2}`);
    // Unconfigured gem must not be forcefully overwritten by the bank
    expect(decoded.skills[0]!.gems[0]!.skillMinion).toBeUndefined();

    // Re-exporting preserves both banked <BeastCompanion> IDs even though the gem has no active skillMinion
    const exported = buildToPobXml(decoded);
    expect(exported).toContain(`<Spectre id="${SYNTH_SPECTRE_ID}" />`);
    expect(exported).toContain(`<BeastCompanion id="${SYNTH_BEAST_1}" />`);
    expect(exported).toContain(`<BeastCompanion id="${SYNTH_BEAST_2}" />`);

    const roundTripped = xmlToBuild(exported);
    expect(roundTripped.config.rawInputs?.beastCompanionIds).toBe(`${SYNTH_BEAST_1},${SYNTH_BEAST_2}`);
  });

  it('round-trips poe2_bindspectre, poe2_summonspectre, and poe2_tamebeast with upstream PoB2 skillId/gemId and clean skillMinionSkill', () => {
    const build = createEmptyBuild('poe2');
    build.skills = [
      {
        id: 'sg_bind',
        label: 'Bind Spectre',
        enabled: true,
        weaponSets: [1, 2],
        gems: [
          {
            instanceId: 'g_bind',
            gemId: 'poe2_bindspectre',
            nameSpec: 'Spectre: Ember Reaver',
            level: 20,
            quality: 20,
            enabled: true,
            skillMinion: SYNTH_SPECTRE_ID,
            skillMinionSkill: 2,
          },
        ],
      },
      {
        id: 'sg_spec',
        label: 'Summon Spectre',
        enabled: true,
        weaponSets: [1, 2],
        gems: [
          {
            instanceId: 'g_spec',
            gemId: 'poe2_summonspectre',
            nameSpec: 'Spectre: Frost Wraith',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre',
            skillMinionSkill: 1,
          },
        ],
      },
      {
        id: 'sg_tame',
        label: 'Tame Beast',
        enabled: true,
        weaponSets: [1, 2],
        gems: [
          {
            instanceId: 'g_tame',
            gemId: 'poe2_tamebeast',
            nameSpec: 'Companion: Werewolf Prowler',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/Werewolves/WerewolfProwler1',
          },
        ],
      },
    ];
    build.mainSkillGroupId = 'sg_bind';

    const xml = buildToPobXml(build);
    expect(xml).toContain(`<Spectre id="${SYNTH_SPECTRE_ID}" />`);
    // H4: Never emit internal poe2_* IDs as XML gemId="..."
    expect(xml).not.toContain('gemId="poe2_bindspectre"');
    expect(xml).not.toContain('gemId="poe2_summonspectre"');
    expect(xml).not.toContain('gemId="poe2_tamebeast"');
    // H2 (Round-2): Bound Bind Spectre / Tame Beast export upstream SummonSpectrePlayer / SummonBeastPlayer
    // so upstream PoB2 reserves Spirit (59 / 107) instead of 0.
    expect(xml).toContain('gemId="Metadata/Items/Gems/SkillGemSummonSpectre" skillId="SummonSpectrePlayer"');
    expect(xml).toContain('gemId="Metadata/Items/Gems/SkillGemSummonBeast" skillId="SummonBeastPlayer"');
    expect(xml).toContain('nameSpec="Spectre: Ember Reaver"');
    expect(xml).toContain(`skillMinion="${SYNTH_SPECTRE_ID}"`);
    // M4 & L4: Emit skillMinionSkill without fabricating skillMinionSkillCalcs
    expect(xml).toContain('skillMinionSkill="2"');
    expect(xml).not.toContain('skillMinionSkillCalcs="2"');

    const decoded = xmlToBuild(xml);
    const bindGem = decoded.skills[0]!.gems[0]!;
    expect(bindGem.gemId).toBe('poe2_summonspectre');
    expect(bindGem.nameSpec).toBe('Spectre: Ember Reaver');
    expect(bindGem.skillMinion).toBe(SYNTH_SPECTRE_ID);
    expect(bindGem.skillMinionSkill).toBe(2);

    const specGem = decoded.skills[1]!.gems[0]!;
    expect(specGem.gemId).toBe('poe2_summonspectre');
    expect(specGem.skillMinion).toBe('Metadata/Monsters/Wraith/WraithSpookyColdSpectre');

    const tameGem = decoded.skills[2]!.gems[0]!;
    expect(tameGem.gemId).toBe('poe2_summonbeast');
    expect(tameGem.nameSpec).toBe('Companion: Werewolf Prowler');

    // Unbound Tame Beast keeps SkillGemTameBeast / TameBeastPlayer, and gemId-only XML still imports as poe2_tamebeast
    const unboundTameBuild = createEmptyBuild('poe2');
    unboundTameBuild.skills = [
      {
        id: 'sg_tame_unbound',
        label: 'Tame Beast',
        enabled: true,
        weaponSets: [1, 2],
        gems: [
          {
            instanceId: 'g_tame_u',
            gemId: 'poe2_tamebeast',
            nameSpec: 'Companion: Werewolf Prowler',
            level: 20,
            quality: 0,
            enabled: true,
          },
        ],
      },
    ];
    // Name-only bound companion resolves WerewolfProwler1 -> exports SummonBeastPlayer + <BeastCompanion> bank (H3)
    const nameOnlyXml = buildToPobXml(unboundTameBuild);
    expect(nameOnlyXml).toContain('<BeastCompanion id="Metadata/Monsters/Werewolves/WerewolfProwler1" />');
    expect(nameOnlyXml).toContain('skillId="SummonBeastPlayer"');

    // Truly unbound Tame Beast (no skillMinion and no resolvable nameSpec) keeps TameBeastPlayer
    unboundTameBuild.skills[0]!.gems[0]!.nameSpec = 'Tame Beast';
    const trulyUnboundXml = buildToPobXml(unboundTameBuild);
    expect(trulyUnboundXml).toContain('gemId="Metadata/Items/Gems/SkillGemTameBeast" skillId="TameBeastPlayer"');
    const decodedUnbound = xmlToBuild(trulyUnboundXml.replace(' skillId="TameBeastPlayer"', ''));
    expect(decodedUnbound.skills[0]!.gems[0]!.gemId).toBe('poe2_tamebeast');

    // R5: Cleared imported Summon Beast / Summon Spectre export unbound TameBeastPlayer / BindSpectrePlayer
    // while preserving banked <BeastCompanion> / <Spectre> lists so PoB2 never auto-rebinds banked monsters.
    const clearedImportedBuild = createEmptyBuild('poe2');
    clearedImportedBuild.config.rawInputs = {
      beastCompanionIds: 'Metadata/Monsters/Werewolves/WerewolfProwler1',
      spectreIds: 'Metadata/Monsters/LeagueAbyss/Lightless/MorayClanCasterSpectre',
    };
    clearedImportedBuild.skills = [
      {
        id: 'sg_cleared_beast',
        label: 'Cleared Beast',
        enabled: true,
        weaponSets: [1, 2],
        gems: [
          {
            instanceId: 'g_cb',
            gemId: 'poe2_summonbeast',
            skillIdAttr: 'SummonBeastPlayer',
            level: 20,
            quality: 0,
            enabled: true,
          },
        ],
      },
      {
        id: 'sg_cleared_spec',
        label: 'Cleared Spectre',
        enabled: true,
        weaponSets: [1, 2],
        gems: [
          {
            instanceId: 'g_cs',
            gemId: 'poe2_summonspectre',
            skillIdAttr: 'SummonSpectrePlayer',
            level: 20,
            quality: 0,
            enabled: true,
          },
        ],
      },
    ];
    const clearedXml = buildToPobXml(clearedImportedBuild);
    expect(clearedXml).toContain('<BeastCompanion id="Metadata/Monsters/Werewolves/WerewolfProwler1" />');
    expect(clearedXml).toContain('<Spectre id="Metadata/Monsters/LeagueAbyss/Lightless/MorayClanCasterSpectre" />');
    expect(clearedXml).toContain('gemId="Metadata/Items/Gems/SkillGemTameBeast" skillId="TameBeastPlayer" nameSpec="Tame Beast"');
    expect(clearedXml).toContain('skillId="BindSpectrePlayer" nameSpec="Bind Spectre"');
    expect(clearedXml).not.toContain('skillId="SummonBeastPlayer"');
    expect(clearedXml).not.toContain('skillId="SummonSpectrePlayer"');
    expect(clearedXml).not.toContain('nameSpec="Tamed Companion"');
    expect(clearedXml).not.toContain('nameSpec="Summon Spectre"');

    // R7: Mixed group [empty Tame Beast, bound Frost Wraith, Spark] translates WebPoB filtered indices (1/2)
    // to upstream PoB2 XML indices (2/3) on export and back to (1/2) on re-import!
    const mixedIdxBuild = createEmptyBuild('poe2');
    mixedIdxBuild.skills = [
      {
        id: 'sg_mixed_idx',
        label: 'Mixed',
        enabled: true,
        weaponSets: [1, 2],
        mainActiveSkillIndex: 1,
        gems: [
          { instanceId: 'g_tb', gemId: 'poe2_tamebeast', level: 20, quality: 0, enabled: true },
          {
            instanceId: 'g_fw',
            gemId: 'poe2_bindspectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre',
            skillMinionSkill: 1,
          },
          { instanceId: 'g_sp', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true },
        ],
      },
    ];
    const xmlSelectFrost = buildToPobXml(mixedIdxBuild);
    expect(xmlSelectFrost).toContain('mainActiveSkill="2" mainActiveSkillCalcs="2"');
    const reimportFrost = xmlToBuild(xmlSelectFrost);
    expect(reimportFrost.skills[0]!.mainActiveSkillIndex ?? 1).toBe(1);

    mixedIdxBuild.skills[0]!.mainActiveSkillIndex = 2;
    const xmlSelectSpark = buildToPobXml(mixedIdxBuild);
    expect(xmlSelectSpark).toContain('mainActiveSkill="3" mainActiveSkillCalcs="3"');
    const reimportSpark = xmlToBuild(xmlSelectSpark);
    expect(reimportSpark.skills[0]!.mainActiveSkillIndex).toBe(2);

    // R8: Leading Blasphemy (Meta) + unbound Tame Beast + bound Frost Wraith -> mainActiveSkill="3", re-imports to 1
    const blasMixedBuild = createEmptyBuild('poe2');
    blasMixedBuild.skills = [
      {
        id: 'sg_blas_mixed',
        label: 'Blasphemy Mixed',
        enabled: true,
        weaponSets: [1, 2],
        mainActiveSkillIndex: 1,
        gems: [
          { instanceId: 'g_bl', gemId: 'poe2_blasphemy', level: 20, quality: 0, enabled: true },
          { instanceId: 'g_tb', gemId: 'poe2_tamebeast', level: 20, quality: 0, enabled: true },
          {
            instanceId: 'g_fw',
            gemId: 'poe2_bindspectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre',
            skillMinionSkill: 1,
          },
        ],
      },
    ];
    const xmlBlas = buildToPobXml(blasMixedBuild);
    expect(xmlBlas).toContain('mainActiveSkill="3" mainActiveSkillCalcs="3"');
    expect(xmlToBuild(xmlBlas).skills[0]!.mainActiveSkillIndex ?? 1).toBe(1);

    // R8: Invalid summons (removed monster ID or non-Beast Companion) serialize as unbound while preserving skillMinion
    const invalidSummonBuild = createEmptyBuild('poe2');
    invalidSummonBuild.skills = [
      {
        id: 'sg_invalid',
        label: 'Invalid Summons',
        enabled: true,
        weaponSets: [1, 2],
        gems: [
          {
            instanceId: 'g_removed',
            gemId: 'poe2_summonspectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/Quadrilla/IcyQuadrillaBossMinion1',
          },
          {
            instanceId: 'g_nonbeast',
            gemId: 'poe2_summonbeast',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre',
          },
        ],
      },
      {
        id: 'sg_valid_fallback',
        label: 'Valid Fallback',
        enabled: true,
        weaponSets: [1, 2],
        gems: [
          {
            instanceId: 'g_fw_fb',
            gemId: 'poe2_summonspectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre',
            skillMinionSkill: 1,
          },
        ],
      },
    ];
    invalidSummonBuild.mainSkillGroupId = 'sg_invalid';
    const invalidXml = buildToPobXml(invalidSummonBuild);
    // Separate-group fallback exports mainSocketGroup="2" because Group 1 has only invalid summons
    expect(invalidXml).toContain('mainSocketGroup="2"');
    // Invalid summons serialize as unbound BindSpectrePlayer / TameBeastPlayer while preserving historical skillMinion
    expect(invalidXml).toContain(
      'skillId="BindSpectrePlayer" nameSpec="Bind Spectre" level="20" quality="0" enabled="true" skillMinion="Metadata/Monsters/Quadrilla/IcyQuadrillaBossMinion1"',
    );
    expect(invalidXml).toContain(
      'gemId="Metadata/Items/Gems/SkillGemTameBeast" skillId="TameBeastPlayer" nameSpec="Tame Beast" level="20" quality="0" enabled="true" skillMinion="Metadata/Monsters/Wraith/WraithSpookyColdSpectre"',
    );

    // R9: Disabled summon group falls back past weaponSets=[] Spark to eligible Frost Wraith (group 3)
    const disabledFallbackBuild = createEmptyBuild('poe2');
    disabledFallbackBuild.skills = [
      {
        id: 'sg_dis_summon',
        label: 'Disabled Summon',
        enabled: true,
        weaponSets: [1, 2],
        gems: [
          {
            instanceId: 'g_dis_comp',
            gemId: 'poe2_summonbeast',
            level: 20,
            quality: 0,
            enabled: false,
            skillMinion: SYNTH_BEAST_1,
          },
        ],
      },
      {
        id: 'sg_empty_ws',
        label: 'Ineligible Spark',
        enabled: true,
        weaponSets: [],
        gems: [{ instanceId: 'g_sp_inelig', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }],
      },
      {
        id: 'sg_elig_frost',
        label: 'Eligible Frost',
        enabled: true,
        weaponSets: [1, 2],
        gems: [
          {
            instanceId: 'g_fw_elig',
            gemId: 'poe2_summonspectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre',
          },
        ],
      },
    ];
    disabledFallbackBuild.mainSkillGroupId = 'sg_dis_summon';
    expect(buildToPobXml(disabledFallbackBuild)).toContain('mainSocketGroup="3"');

    // R10: Disabled or off-set main group with usable actives must NOT switch mainSocketGroup;
    // bare tail & lowercase unresolved IDs serialize unbound when official catalog is loaded.
    const offSetUsableBuild = createEmptyBuild('poe2');
    offSetUsableBuild.activeWeaponSet = 1;
    offSetUsableBuild.skills = [
      {
        id: 'sg_offset_usable',
        label: 'Off-Set Usable',
        enabled: true,
        weaponSets: [2],
        gems: [
          { instanceId: 'g_tb_u', gemId: 'poe2_tamebeast', level: 20, quality: 0, enabled: true },
          { instanceId: 'g_sp_u', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true },
        ],
      },
      {
        id: 'sg_other_ws1',
        label: 'WS1 Frost',
        enabled: true,
        weaponSets: [1, 2],
        gems: [
          {
            instanceId: 'g_fw_ws1',
            gemId: 'poe2_summonspectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre',
          },
        ],
      },
    ];
    offSetUsableBuild.mainSkillGroupId = 'sg_offset_usable';
    expect(buildToPobXml(offSetUsableBuild)).toContain('mainSocketGroup="1"');

    const bareRemovedBuild = createEmptyBuild('poe2');
    bareRemovedBuild.skills = [
      {
        id: 'sg_bare_rem',
        label: 'Bare Removed',
        enabled: true,
        weaponSets: [1, 2],
        gems: [
          {
            instanceId: 'g_bare1',
            gemId: 'poe2_summonspectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'IcyQuadrillaBossMinion1',
          },
          {
            instanceId: 'g_lower1',
            gemId: 'poe2_summonbeast',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'metadata/monsters/removed/somebeast',
          },
        ],
      },
    ];
    const bareRemovedXml = buildToPobXml(bareRemovedBuild);
    expect(bareRemovedXml).toContain(
      'skillId="BindSpectrePlayer" nameSpec="Bind Spectre" level="20" quality="0" enabled="true" skillMinion="IcyQuadrillaBossMinion1"',
    );
    expect(bareRemovedXml).toContain(
      'gemId="Metadata/Items/Gems/SkillGemTameBeast" skillId="TameBeastPlayer" nameSpec="Tame Beast" level="20" quality="0" enabled="true" skillMinion="metadata/monsters/removed/somebeast"',
    );

    // R9: When official catalog is unavailable, unresolved Companion bindings & indices are preserved on export/import
    clearOfficialPoe2SpectresForTest();
    const offlineBeastBuild = createEmptyBuild('poe2');
    offlineBeastBuild.skills = [
      {
        id: 'sg_off_beast',
        label: 'Offline Beast',
        enabled: true,
        weaponSets: [1, 2],
        mainActiveSkillIndex: 2,
        gems: [
          {
            instanceId: 'g_off_b',
            gemId: 'poe2_summonbeast',
            nameSpec: 'Companion: Antlion',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/UnloadedCatalog/AntlionBeast',
          },
          { instanceId: 'g_off_sp', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true },
        ],
      },
    ];
    const offlineXml = buildToPobXml(offlineBeastBuild);
    expect(offlineXml).toContain('<BeastCompanion id="Metadata/Monsters/UnloadedCatalog/AntlionBeast" />');
    expect(offlineXml).toContain('gemId="Metadata/Items/Gems/SkillGemSummonBeast" skillId="SummonBeastPlayer"');
    expect(offlineXml).toContain('mainActiveSkill="2" mainActiveSkillCalcs="2"');
    const reimportedOffline = xmlToBuild(offlineXml);
    expect(reimportedOffline.skills[0]!.mainActiveSkillIndex).toBe(2);
    expect(reimportedOffline.skills[0]!.gems[0]!.skillMinion).toBe(
      'Metadata/Monsters/UnloadedCatalog/AntlionBeast',
    );
  });

  it('preserves distinct skillMinionSkill and skillMinionSkillCalcs independently without cross-bleeding (M1)', () => {
    const xmlWithBoth = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Witch" ascendClassName="None" mainSocketGroup="1">
    <Spectre id="Metadata/Monsters/Wraith/WraithSpookyColdSpectre" />
  </Build>
  <Tree activeSpec="1"><Spec title="Default" treeVersion="1_0" classId="1" ascendClassId="0" nodes="54447" /></Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1" label="Both">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonSpectre" skillId="SummonSpectrePlayer" nameSpec="Spectre: Frost Wraith" level="20" quality="0" enabled="true" skillMinion="Metadata/Monsters/Wraith/WraithSpookyColdSpectre" skillMinionSkill="1" skillMinionSkillCalcs="2" />
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" label="CalcsOnly">
        <Gem gemId="Metadata/Items/Gems/SkillGemSummonSpectre" skillId="SummonSpectrePlayer" nameSpec="Spectre: Frost Wraith" level="20" quality="0" enabled="true" skillMinion="Metadata/Monsters/Wraith/WraithSpookyColdSpectre" skillMinionSkillCalcs="3" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1" /></Items>
  <Config activeConfigSet="1"><ConfigSet id="1" /></Config>
</PathOfBuilding2>`;
    const decoded = xmlToBuild(xmlWithBoth);
    const bothGem = decoded.skills[0]!.gems[0]!;
    expect(bothGem.skillMinionSkill).toBe(1);
    expect(bothGem.skillMinionSkillCalcs).toBe(2);

    const calcsOnlyGem = decoded.skills[1]!.gems[0]!;
    expect(calcsOnlyGem.skillMinionSkill).toBeUndefined();
    expect(calcsOnlyGem.skillMinionSkillCalcs).toBe(3);

    const reExported = buildToPobXml(decoded);
    expect(reExported).toContain('skillMinionSkill="1" skillMinionSkillCalcs="2"');
    expect(reExported).toContain('skillMinion="Metadata/Monsters/Wraith/WraithSpookyColdSpectre" skillMinionSkillCalcs="3"');
    expect(reExported).not.toContain('skillMinionSkill="3"');
  });

  it('caps exported <Spectre> and <BeastCompanion> banks at MAX_XML_MINION_IDS (128) so re-import never fails', () => {
    const build = createEmptyBuild('poe2');
    const bankedBeasts = Array.from({ length: 128 }, (_, i) => `Metadata/Monsters/Bank/Beast${i}`);
    const bankedSpectres = Array.from({ length: 128 }, (_, i) => `Metadata/Monsters/Bank/Spectre${i}`);
    build.config.rawInputs = {
      beastCompanionIds: bankedBeasts.join(','),
      spectreIds: bankedSpectres.join(','),
    };
    build.skills = [
      {
        id: 'sg_129',
        label: 'Active 129th',
        enabled: true,
        weaponSets: [1, 2],
        gems: [
          {
            instanceId: 'g_b129',
            gemId: 'poe2_summonbeast',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: SYNTH_BEAST_1,
          },
          {
            instanceId: 'g_s129',
            gemId: 'poe2_summonspectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: SYNTH_SPECTRE_ID,
          },
        ],
      },
    ];
    build.mainSkillGroupId = 'sg_129';

    const xml = buildToPobXml(build);
    const beastMatches = xml.match(/<BeastCompanion\b/g) ?? [];
    const spectreMatches = xml.match(/<Spectre\b/g) ?? [];
    expect(beastMatches.length).toBe(128);
    expect(spectreMatches.length).toBe(128);
    expect(xml).toContain(`<BeastCompanion id="${SYNTH_BEAST_1}" />`);
    expect(xml).toContain(`<Spectre id="${SYNTH_SPECTRE_ID}" />`);

    const reimported = xmlToBuild(xml);
    expect(reimported.skills[0]!.gems[0]!.skillMinion).toBe(SYNTH_BEAST_1);
    expect(reimported.skills[0]!.gems[1]!.skillMinion).toBe(SYNTH_SPECTRE_ID);
  });
});

describe('PoE 2 WeGame & Maxroll Spectre / Companion resolution', () => {
  it('resolves WeGame Spectre & Companion prefixes and properties into canonical skillMinion IDs', () => {
    const build = parseWeGamePoe2Build({
      roleInfo: { role: { name: 'SummonerTest', level: 90, class_name: '女巫' } },
      skills: {
        skills: [
          {
            baseType: '灵体：余烬掠夺者',
            properties: [{ name: '等级', values: [['20', 0]] }],
          },
          {
            baseType: '伙伴：岩隙猎犬',
            properties: [{ name: '等级', values: [['19', 0]] }],
          },
          {
            baseType: '束缚灵体',
            properties: [
              { name: '等级', values: [['20', 0]] },
              { name: '灵体', values: [['余烬掠夺者', 0]] },
            ],
          },
        ],
      },
    });

    const spectreGem = build.skills[0]!.gems[0]!;
    expect(spectreGem.gemId).toBe('poe2_summonspectre');
    expect(spectreGem.skillMinion).toBe(SYNTH_SPECTRE_ID);
    expect(spectreGem.nameSpec).toBe('灵体：余烬掠夺者');

    const companionGem = build.skills[1]!.gems[0]!;
    expect(companionGem.gemId).toBe('poe2_summonbeast');
    expect(companionGem.skillMinion).toBe(SYNTH_BEAST_1);
    expect(companionGem.nameSpec).toBe('伙伴：岩隙猎犬');

    const bindGem = build.skills[2]!.gems[0]!;
    expect(bindGem.gemId).toBe('poe2_bindspectre');
    expect(bindGem.skillMinion).toBe(SYNTH_SPECTRE_ID);

    // H7: Spectre & Companion gems without inventoryId must NOT receive a forced 0 Spirit override
    expect(spectreGem.spiritReservationOverride).toBeUndefined();
    expect(companionGem.spiritReservationOverride).toBeUndefined();
    expect(bindGem.spiritReservationOverride).toBeUndefined();

    // H6: Even when the official Spectre catalog is not loaded, distinct bare Spectres keep distinct nameSpecs
    // and raw Metadata/Monsters/... paths are preserved verbatim as skillMinion.
    clearOfficialPoe2SpectresForTest();
    const unloadedBuild = parseWeGamePoe2Build({
      roleInfo: { role: { name: 'UnloadedCatalogTest', level: 90, class_name: '女巫' } },
      skills: {
        skills: [
          {
            baseType: '灵体：未知怪物甲',
            properties: [{ name: '等级', values: [['20', 0]] }],
          },
          {
            baseType: '灵体：未知怪物乙',
            properties: [{ name: '等级', values: [['20', 0]] }],
          },
          {
            baseType: '束缚灵体',
            properties: [
              { name: '等级', values: [['20', 0]] },
              { name: '灵体', values: [['Metadata/Monsters/Unloaded/RawSpectre01', 0]] },
            ],
          },
        ],
      },
    });
    expect(unloadedBuild.skills).toHaveLength(3);
    expect(unloadedBuild.skills[0]!.gems[0]!.nameSpec).toBe('灵体：未知怪物甲');
    expect(unloadedBuild.skills[1]!.gems[0]!.nameSpec).toBe('灵体：未知怪物乙');
    expect(unloadedBuild.skills[2]!.gems[0]!.skillMinion).toBe('Metadata/Monsters/Unloaded/RawSpectre01');
  });

  it('resolves Maxroll planner Spectre / Companion metadata and skillMinionSkill', () => {
    const build = parseMaxrollPoe2Planner({
      id: 'spectretest1',
      name: 'Spectre Test',
      game: 'poe2',
      data: {
        profiles: [
          {
            name: 'Endgame',
            class: 'Witch',
            ascendancy: 'Infernalist',
            level: 92,
            skills: {
              steps: [
                {
                  name: 'Main',
                  skills: [
                    {
                      name: 'Ember Reaver Setup',
                      gems: [
                        {
                          id: 'SkillGemSummonSpectre',
                          level: 20,
                          quality: 20,
                          spectre: 'Ember Reaver',
                          skillMinionSkill: 2,
                        },
                      ],
                    },
                    {
                      name: 'Companion Setup',
                      gems: [
                        {
                          id: 'Companion: Cragstalker Hound',
                          level: 20,
                        },
                      ],
                    },
                    {
                      name: 'Bind Setup',
                      gems: [
                        {
                          id: 'BindSpectre',
                          level: 20,
                          monster: 'EmberReaverSpectre',
                          skillMinionSkill: '1',
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
    });

    const spectreGem = build.skills[0]!.gems[0]!;
    expect(spectreGem.gemId).toBe('poe2_summonspectre');
    expect(spectreGem.skillMinion).toBe(SYNTH_SPECTRE_ID);
    expect(spectreGem.skillMinionSkill).toBe(2);

    const compGem = build.skills[1]!.gems[0]!;
    expect(compGem.gemId).toBe('poe2_summonbeast');
    expect(compGem.skillMinion).toBe(SYNTH_BEAST_1);
    expect(compGem.nameSpec).toBe('Companion: Cragstalker Hound');

    const bindGem = build.skills[2]!.gems[0]!;
    expect(bindGem.gemId).toBe('poe2_bindspectre');
    expect(bindGem.skillMinion).toBe(SYNTH_SPECTRE_ID);
    expect(bindGem.skillMinionSkill).toBe(1);

    // H6 & H7: Unrelated gems (e.g. Spark) must never receive monster fields,
    // while raw Metadata/Monsters/... paths on Spectre gems survive even when catalog is unloaded.
    clearOfficialPoe2SpectresForTest();
    const edgeBuild = parseMaxrollPoe2Planner({
      id: 'spectreedge1',
      name: 'Spectre Edge',
      game: 'poe2',
      data: {
        profiles: [
          {
            name: 'Edge',
            class: 'Witch',
            ascendancy: 'Infernalist',
            level: 90,
            skills: {
              steps: [
                {
                  name: 'Main',
                  skills: [
                    {
                      name: 'Spark Setup',
                      gems: [
                        {
                          id: 'SkillGemSpark',
                          level: 20,
                          monster: 'Ember Reaver',
                          skillMinion: 'Metadata/Monsters/Bogus/ShouldNotAttach',
                          skillMinionSkill: 2,
                        },
                      ],
                    },
                    {
                      name: 'Raw Metadata Spectre',
                      gems: [
                        {
                          id: 'SkillGemSummonSpectre',
                          level: 20,
                          skillMinion: 'Metadata/Monsters/Unloaded/RawMaxrollSpectre',
                          skillMinionSkill: 2,
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
    });
    const sparkGem = edgeBuild.skills[0]!.gems[0]!;
    expect(sparkGem.gemId).toBe('poe2_spark');
    expect(sparkGem.skillMinion).toBeUndefined();
    expect(sparkGem.skillMinionSkill).toBeUndefined();
    expect(sparkGem.nameSpec).toBeUndefined();

    const rawSpecGem = edgeBuild.skills[1]!.gems[0]!;
    expect(rawSpecGem.gemId).toBe('poe2_summonspectre');
    expect(rawSpecGem.skillMinion).toBe('Metadata/Monsters/Unloaded/RawMaxrollSpectre');
    expect(rawSpecGem.skillMinionSkill).toBe(2);
  });
});

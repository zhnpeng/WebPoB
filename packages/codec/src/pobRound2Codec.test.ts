import { describe, expect, it } from 'vitest';
import { buildToPobXml, encodeBuildToPobCode, importBuildFromCode, xmlToBuild } from './pobCode.js';
import { formatItemToPobText, parseItemText } from './itemParser.js';

describe('Round 2 Codec Extensions: multi-part skills, Vaal globals, PoE 2 statSet & runes', () => {
  it.each([true, false])('preserves explicit noReservation=%s for item-granted base reservation', (noReservation) => {
    const build = xmlToBuild(`<PathOfBuilding2><Build className="Sorceress" level="90"/>
      <Tree><Spec nodes=""/></Tree><Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true">
      <Gem nameSpec="Spark" level="20" quality="0" enabled="true" noReservation="${noReservation}"/>
      </Skill></SkillSet></Skills><Items/><Config/></PathOfBuilding2>`);
    expect(build.skills[0]!.gems[0]!.noReservation).toBe(noReservation);
    const xml = buildToPobXml(build);
    expect(xml).toContain(`noReservation="${noReservation}"`);
    expect(xmlToBuild(xml).skills[0]!.gems[0]!.noReservation).toBe(noReservation);
  });

  it.each([true, false])('round-trips PoE 2 raw buff configuration and projectile selection (Demon Form %s)', (inDemonForm) => {
    const rawInputs = { configResonanceCount: 255, elementalConfluxElement: 2, windDancerStacks: 4,
      scavengedPlatingStacks: 12, inDemonForm, demonFormStacks: 17 };
    const inputs = Object.entries(rawInputs).map(([key, value]) =>
      `<Input name="${key}" ${typeof value === 'boolean' ? 'boolean' : 'number'}="${value}"/>`).join('');
    const build = xmlToBuild(`<PathOfBuilding2><Build className="Monk" level="90"/>
      <Tree><Spec nodes=""/></Tree><Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" skillPart="2">
      <Gem nameSpec="Spark" skillId="SparkPlayer" enabled="true" level="20" quality="20" statSetIndex="2"/>
      </Skill></SkillSet></Skills><Items/><Config activeConfigSet="1"><ConfigSet id="1">${inputs}</ConfigSet></Config></PathOfBuilding2>`);
    const xml = buildToPobXml(build);
    expect(xml).toContain('skillPart="2"');
    expect(xml).toContain('statSetIndex="2"');
    expect(xmlToBuild(xml).config.rawInputs).toMatchObject(rawInputs);
    build.config.rawInputs = { ...rawInputs, configResonanceCount: Infinity, demonFormStacks: NaN };
    const invalidXml = buildToPobXml(build);
    expect(invalidXml).not.toContain('name="configResonanceCount"');
    expect(invalidXml).not.toContain('name="demonFormStacks"');
  });

  it.each([true, false])('round-trips PoE 2 count hints with explicit zero inputs present=%s', (hasInputs) => {
    const placeholders = { demonFormStacks: 10, multiplierSacrificialFlame: 3 };
    const xml = `<PathOfBuilding2><Build className="Witch"/><Config activeConfigSet="2">
      <ConfigSet id="1"><Input name="demonFormStacks" number="19"/></ConfigSet>
      <ConfigSet id="2">
        ${Object.entries(placeholders).map(([key, fallback]) =>
          `<Placeholder name="${key}" number="${fallback}"/>${hasInputs ? `<Input name="${key}" number="0"/>` : ''}`).join('')}
      </ConfigSet>
    </Config></PathOfBuilding2>`;
    const build = xmlToBuild(xml);
    const reimport = importBuildFromCode(encodeBuildToPobCode(build));
    for (const [key, fallback] of Object.entries(placeholders)) {
      for (const candidate of [build, reimport.build]) {
        expect(candidate.config.rawInputs?.[key]).toBe(hasInputs ? 0 : undefined);
      }
      expect(reimport.xml).toContain(`<Placeholder name="${key}" number="${fallback}" />`);
      expect(reimport.xml.includes(`<Input name="${key}"`)).toBe(hasInputs);
      if (hasInputs) expect(reimport.xml).toContain(`<Input name="${key}" number="0" />`);
    }
  });

  it.each([[0, 0], [10, 50]])('round-trips Satiated=%d and enemies frozen=%d as numeric inputs', (satiated, frozen) => {
    const build = xmlToBuild(`<PathOfBuilding2><Build className="Witch"/><Config>
      <Input name="multiplierSatiated" number="${satiated}"/>
      <Input name="multiplierEnemyFrozenPast8s" number="${frozen}"/>
    </Config></PathOfBuilding2>`);
    const expected = { multiplierSatiated: satiated, multiplierEnemyFrozenPast8s: frozen };
    expect(build.config.rawInputs).toMatchObject(expected);
    const { build: reimported, xml } = importBuildFromCode(encodeBuildToPobCode(build));
    expect(reimported.config.rawInputs).toMatchObject(expected);
    for (const [key, value] of Object.entries(expected)) {
      expect(xml).toContain(`<Input name="${key}" number="${value}" />`);
    }
  });

  it('exports a legacy string zero in a numeric PoE 2 count input', () => {
    const build = xmlToBuild('<PathOfBuilding2><Build className="Witch"/><Config/></PathOfBuilding2>');
    build.config.rawInputs = { demonFormStacks: '0', multiplierSacrificialFlame: '0' };
    const xml = buildToPobXml(build);
    expect(xmlToBuild(xml).config.rawInputs).toMatchObject({ demonFormStacks: 0, multiplierSacrificialFlame: 0 });
    expect(xml).not.toContain('<Placeholder name="demonFormStacks"');
    expect(xml).not.toContain('<Placeholder name="multiplierSacrificialFlame"');
  });

  it('parses skillPartCalcs / skillPart, enableGlobal1 / enableGlobal2, and source on PoE 1 skills and round-trips losslessly', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="95" targetVersion="3_0" className="Marauder" ascendClassName="Juggernaut" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" nodes="" /></Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" slot="Body Armour" label="Main Skill" skillPart="2" skillPartCalcs="1" source="Item:1:Body Armour">
        <Gem nameSpec="Ice Nova of Frostbolts" level="21" quality="20" enabled="true" skillPartCalcs="2" enableGlobal1="true" enableGlobal2="false" />
        <Gem nameSpec="Cyclone" level="20" quality="0" enabled="true" skillPart="3" enableGlobal1="false" enableGlobal2="true" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1" /></Items>
  <Config activeConfigSet="1"><ConfigSet id="1" /></Config>
  <Notes></Notes>
</PathOfBuilding>`;

    const build = xmlToBuild(xml);
    expect(build.skills).toHaveLength(1);
    const group = build.skills[0]!;
    expect(group.skillPart).toBe(2);
    expect(group.source).toBe('Item:1:Body Armour');
    expect(group.gems).toHaveLength(2);

    const gem0 = group.gems[0]!;
    expect(gem0.skillPart).toBe(2);
    expect(gem0.enableGlobal1).toBe(true);
    expect(gem0.enableGlobal2).toBe(false);

    const gem1 = group.gems[1]!;
    expect(gem1.skillPart).toBe(3);
    expect(gem1.enableGlobal1).toBe(false);
    expect(gem1.enableGlobal2).toBe(true);

    // Round-trip through buildToPobXml -> xmlToBuild
    const exportedXml = buildToPobXml(build);
    expect(exportedXml).toContain('skillPart="2"');
    expect(exportedXml).toContain('enableGlobal1="true"');
    expect(exportedXml).toContain('enableGlobal2="false"');
    expect(exportedXml).toContain('enableGlobal1="false"');
    expect(exportedXml).toContain('enableGlobal2="true"');
    expect(exportedXml).toContain('source="Item:1:Body Armour"');

    const reimported = xmlToBuild(exportedXml);
    expect(reimported.skills[0]!.skillPart).toBe(2);
    expect(reimported.skills[0]!.source).toBe('Item:1:Body Armour');
    expect(reimported.skills[0]!.gems[0]!.skillPart).toBe(2);
    expect(reimported.skills[0]!.gems[0]!.enableGlobal1).toBe(true);
    expect(reimported.skills[0]!.gems[0]!.enableGlobal2).toBe(false);
    expect(reimported.skills[0]!.gems[1]!.skillPart).toBe(3);
    expect(reimported.skills[0]!.gems[1]!.enableGlobal1).toBe(false);
    expect(reimported.skills[0]!.gems[1]!.enableGlobal2).toBe(true);
  });

  it('parses PoE 2 statSetIndexCalcs / statSetIndex on both <Skill> and <Gem> and preserves them on round-trip', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" targetVersion="0_1" className="Huntress" ascendClassName="Amazon" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Default" treeVersion="0_5" nodes="" /></Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" label="Twister Setup" statSetIndex="2" statSetIndexCalcs="1" set1="true" set2="false">
        <Gem nameSpec="Spark" level="20" quality="20" enabled="true" statSetIndexCalcs="2" count="3" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1" /></Items>
  <Config activeConfigSet="1"><ConfigSet id="1" /></Config>
  <Notes></Notes>
</PathOfBuilding2>`;

    const build = xmlToBuild(xml);
    expect(build.game).toBe('poe2');
    const group = build.skills[0]!;
    expect(group.statSetIndex).toBe(2);
    expect(group.weaponSets).toEqual([1]);
    expect(group.gems[0]!.statSetIndex).toBe(2);
    expect(group.gems[0]!.count).toBe(3);

    const exportedXml = buildToPobXml(build);
    expect(exportedXml).toContain('statSetIndex="2"');
    const reimported = xmlToBuild(exportedXml);
    expect(reimported.skills[0]!.statSetIndex).toBe(2);
    expect(reimported.skills[0]!.gems[0]!.statSetIndex).toBe(2);
    expect(reimported.skills[0]!.gems[0]!.count).toBe(3);
  });

  it('parses Morior Invictus PoE 2 Sockets: S S S S S + 5 Rune lines preserving duplicates and clamping filledSocketCount', () => {
    const moriorText = `Rarity: UNIQUE
Morior Invictus
Grand Regalia
Quality: 20
Sockets: S S S S S
Rune: Perfect Mind Rune
Rune: Perfect Mind Rune
Rune: Perfect Mind Rune
Rune: Perfect Mind Rune
Rune: Greater Iron Rune
Implicits: 5
{rune}+35 to maximum Mana
{rune}+35 to maximum Mana
{rune}+35 to maximum Mana
{rune}+35 to maximum Mana
{rune}20% increased Armour, Evasion and Energy Shield
+10% to all Elemental Resistances per Socketed Soul Core or Rune
5% increased Attributes per Socketed Soul Core or Rune`;

    const item = parseItemText(moriorText, 'morior_1', 'poe2');
    expect(item).not.toBeNull();
    expect(item!.socketCount).toBe(5);
    expect(item!.runes).toEqual([
      'Perfect Mind Rune',
      'Perfect Mind Rune',
      'Perfect Mind Rune',
      'Perfect Mind Rune',
      'Greater Iron Rune',
    ]);
    expect(item!.runes).toHaveLength(5);
    expect(item!.filledSocketCount).toBe(5);

    // Round-trip formatting preserves Sockets & all 5 Rune lines
    const formatted = formatItemToPobText(item!);
    expect(formatted).toContain('Sockets: S S S S S');
    expect((formatted.match(/^Rune: Perfect Mind Rune$/gm) ?? []).length).toBe(4);
    expect(formatted).toContain('Rune: Greater Iron Rune');

    const reparsed = parseItemText(formatted, 'morior_2', 'poe2');
    expect(reparsed!.socketCount).toBe(5);
    expect(reparsed!.runes).toHaveLength(5);
    expect(reparsed!.filledSocketCount).toBe(5);
  });

  it('clamps filledSocketCount to socketCount when multi-line rune implicits exceed socket count', () => {
    const itemText = `Rarity: RARE
Test Regalia
Grand Regalia
Sockets: S S
Implicits: 4
{rune}+25 to maximum Mana
{rune}+10 to Intelligence
{rune}+25 to maximum Mana
{rune}+10 to Intelligence
+80 to maximum Life`;

    const item = parseItemText(itemText, 'clamped_1', 'poe2');
    expect(item).not.toBeNull();
    expect(item!.socketCount).toBe(2);
    expect(item!.filledSocketCount).toBe(2);
  });

  it('parses PoE 1 linked Sockets: R-G-B-W and jewellery Catalyst / CatalystQuality headers', () => {
    const ringText = `Rarity: RARE
Tempest Loop
Amethyst Ring
Catalyst: Fertile
CatalystQuality: 20
Sockets: R-G-B-W
Implicits: 1
+23% to Chaos Resistance
+75 to maximum Life`;

    const item = parseItemText(ringText, 'ring_1', 'poe1');
    expect(item).not.toBeNull();
    expect(item!.socketCount).toBe(4);
    expect(item!.filledSocketCount).toBe(0);
    expect(item!.catalyst).toBe('Fertile');
    expect(item!.catalystQuality).toBe(20);

    const formatted = formatItemToPobText(item!);
    expect(formatted).toContain('Catalyst: Fertile');
    expect(formatted).toContain('CatalystQuality: 20');
    const reparsed = parseItemText(formatted, 'ring_2', 'poe1');
    expect(reparsed!.catalyst).toBe('Fertile');
    expect(reparsed!.catalystQuality).toBe(20);
    expect(reparsed!.socketCount).toBe(4);
  });

  it('resolves default enemyLevel, enemyArmour & enemyEvasion per PoB 2 ConfigOptions.lua & PoB 1 CalcSetup.lua', () => {
    // 1. PoE 2 Pinnacle default (even when character level < 82) -> enemyLevel=82, armour=8063, evasion=1175
    const poe2Pinnacle = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="71" className="Druid" ascendClassName="Shaman" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec treeVersion="0_5" nodes="" /></Tree>
  <Config activeConfigSet="1"><ConfigSet id="1"></ConfigSet></Config>
</PathOfBuilding2>`);
    expect(poe2Pinnacle.config.enemyIsBoss).toBe('Pinnacle');
    expect(poe2Pinnacle.config.enemyLevel).toBe(82);
    expect(poe2Pinnacle.config.enemyArmour).toBe(8063);
    expect(poe2Pinnacle.config.enemyEvasion).toBe(1175);

    // 2. PoE 2 Normal enemy (lv77 character, no explicit enemyLevel) -> enemyLevel=77, 1.0x monster table (4053 / 853)
    const poe2NormalLv77 = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="77" className="Warrior" ascendClassName="Smith of Kitava" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec treeVersion="0_5" nodes="" /></Tree>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="None" />
  </ConfigSet></Config>
</PathOfBuilding2>`);
    expect(poe2NormalLv77.config.enemyLevel).toBe(77);
    expect(poe2NormalLv77.config.enemyArmour).toBe(4053);
    expect(poe2NormalLv77.config.enemyEvasion).toBe(853);

    // 3. PoE 2 Normal enemy (lv95 character -> capped at MaxEnemyLevel 85) -> 6355 / 996
    const poe2NormalLv95 = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="95" className="Ranger" ascendClassName="Deadeye" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec treeVersion="0_5" nodes="" /></Tree>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="None" />
  </ConfigSet></Config>
</PathOfBuilding2>`);
    expect(poe2NormalLv95.config.enemyLevel).toBe(85);
    expect(poe2NormalLv95.config.enemyArmour).toBe(6355);
    expect(poe2NormalLv95.config.enemyEvasion).toBe(996);

    // 4. PoE 2 explicit enemyLevel=64 Normal enemy -> exact 1.0x monster table (1906 / 648)
    const poe2NormalLv64 = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="71" className="Warrior" ascendClassName="Titan" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec treeVersion="0_5" nodes="" /></Tree>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="None" />
    <Input name="enemyLevel" number="64" />
  </ConfigSet></Config>
</PathOfBuilding2>`);
    expect(poe2NormalLv64.config.enemyLevel).toBe(64);
    expect(poe2NormalLv64.config.enemyArmour).toBe(1906);
    expect(poe2NormalLv64.config.enemyEvasion).toBe(648);

    // 5. PoE 2 Standard Boss (Guardian) explicit enemyLevel=80 -> exact 1.0x monster table (4803 / 905)
    const poe2BossLv80 = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="93" className="Huntress" ascendClassName="Ritualist" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec treeVersion="0_5" nodes="" /></Tree>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="Boss" />
    <Input name="enemyLevel" number="80" />
  </ConfigSet></Config>
</PathOfBuilding2>`);
    expect(poe2BossLv80.config.enemyLevel).toBe(80);
    expect(poe2BossLv80.config.enemyArmour).toBe(4803);
    expect(poe2BossLv80.config.enemyEvasion).toBe(905);

    // 6. PoE 1 low-level Normal enemy defaults to min(84, level); Pinnacle defaults to 84
    const poe1Normal = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="70" className="Witch" ascendClassName="Necromancer" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec treeVersion="3_30" nodes="" /></Tree>
  <Config activeConfigSet="1"><ConfigSet id="1">
    <Input name="enemyIsBoss" string="None" />
  </ConfigSet></Config>
</PathOfBuilding>`);
    expect(poe1Normal.config.enemyLevel).toBe(70);
  });

  it('skips removed PoE 2 v0.1 Cruel quest rewards while preserving Act 1-4 / Interlude quests and <AttributeOverride> cleanly', () => {
    const build = xmlToBuild(`<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="95" className="Monk" ascendClassName="Invoker" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec treeVersion="0_1" nodes="48773,58814,59538">
      <Overrides>
        <AttributeOverride dexNodes="48773" intNodes="58814" strNodes="59538" />
      </Overrides>
    </Spec>
  </Tree>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="questAct3CruelThe Venom Crypts" string="+5 to All Attributes" />
      <Input name="questAct3NormalThe Venom Crypts" string="25% increased Mana Regeneration Rate" />
      <Input name="questAct 4Halls Of The DeadNgamahu&apos;s Test" string="+5 to Strength" />
    </ConfigSet>
  </Config>
</PathOfBuilding2>`);
    expect(build.tree.attributeOverrides).toEqual({
      48773: 'dex',
      58814: 'int',
      59538: 'str',
    });
    expect(build.config.customMods).not.toContain('+5 to All Attributes');
    expect(build.config.customMods).toContain('25% increased Mana Regeneration Rate');
    expect(build.config.customMods).toContain('+5 to Strength');
  });

  it('decodes PoE 1 skillMineCount, guards skillStageCountCalcs, and normalizes numeric Stationary/Channelling/Self-Curse/Brands/Impale/Adrenaline config inputs', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build level="98" targetVersion="3_0" className="Shadow" ascendClassName="Trickster" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" nodes="" /></Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" slot="Body Armour" label="Main Mines">
        <Gem nameSpec="Ice Nova of Frostbolts" level="21" quality="0" enabled="true" skillMineCount="10" skillStageCountCalcs="8" />
        <Gem nameSpec="Cyclone" level="20" quality="20" enabled="true" />
      </Skill>
      <Skill enabled="true" slot="Helmet" label="Explicit Stage">
        <Gem nameSpec="Cyclone" level="20" quality="20" enabled="true" skillStageCount="5" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1" /></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="conditionStationary" number="2" />
      <Input name="multiplierChannelling" number="3" />
      <Input name="ActiveBrands" number="5" />
      <Input name="conditionImpaledRecently" boolean="true" />
      <Input name="conditionAdrenaline" boolean="true" />
      <Input name="playerCursedWithConductivity" number="1" />
      <Input name="playerCursedWithDespair" number="1" />
      <Input name="playerCursedWithEnfeeble" boolean="true" />
    </ConfigSet>
  </Config>
  <Notes></Notes>
</PathOfBuilding>`;

    const build = xmlToBuild(xml);
    // skillMineCount on main skill gem populates activeMineCount & multiplierActiveMines
    expect(build.skills[0]!.gems[0]!.mineCount).toBe(10);
    expect(xmlToBuild(buildToPobXml(build)).skills[0]!.gems[0]!.mineCount).toBe(10);
    expect(build.config.rawInputs?.activeMineCount).toBe(10);
    expect(build.config.rawInputs?.multiplierActiveMines).toBe(10);
    // PoE 1 MAIN mode ignores skillStageCountCalcs, but honors explicit skillStageCount
    expect(build.skills[0]!.gems[0]!.stageCount).toBeUndefined();
    expect(build.skills[1]!.gems[0]!.stageCount).toBe(5);
    // Numeric conditionStationary sets both boolean conditionStationary & multiplierStationarySeconds
    expect(build.config.rawInputs?.conditionStationary).toBe(true);
    expect(build.config.rawInputs?.multiplierStationarySeconds).toBe(2);
    // multiplierChannelling sets channellingTime & conditionChannelling
    expect(build.config.rawInputs?.channellingTime).toBe(3);
    expect(build.config.rawInputs?.conditionChannelling).toBe(true);
    // ActiveBrands -> multiplierActiveBrand
    expect(build.config.rawInputs?.multiplierActiveBrand).toBe(5);
    // Self-curses count -> multiplierCurseOnSelf & conditionCursed
    expect(build.config.rawInputs?.multiplierCurseOnSelf).toBe(3);
    expect(build.config.rawInputs?.conditionCursed).toBe(true);
    // ImpaledRecently & Adrenaline aliases
    expect(build.config.rawInputs?.conditionImpaledEnemyRecently).toBe(true);
    expect(build.config.rawInputs?.buffAdrenaline).toBe(true);
  });

  it('Wave 4O-B: aligns multi-loadout activeSpec / activeItemSet / ConfigSet, legacy direct Slots & Phrecia _alternate nodes', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build className="Duelist" ascendClassName="Aristocrat" level="100" mainSocketGroup="1" />
  <Tree activeSpec="2">
    <Spec title="Early" treeVersion="3_27_alternate" nodes="1,2748" />
    <Spec title="Endgame" treeVersion="3_27_alternate" nodes="1,2748,50743" />
  </Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true"><Gem nameSpec="Blade Flurry" level="20" quality="20" enabled="true" /></Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="2" useSecondWeaponSet="false">
    <Item id="1">Rarity: RARE\nTest Helm A\nHubris Circlet\n+50 to maximum Life</Item>
    <Item id="2">Rarity: RARE\nTest Helm B\nHubris Circlet\n+100 to maximum Life</Item>
    <ItemSet id="3" title="Entering Maps"><Slot name="Helmet" itemId="1" /></ItemSet>
    <ItemSet id="2" title="Mid Game"><Slot name="Helmet" itemId="2" /></ItemSet>
  </Items>
  <Config activeConfigSet="2">
    <ConfigSet id="3"><Input name="usePowerCharges" boolean="false" /></ConfigSet>
    <ConfigSet id="2"><Input name="usePowerCharges" boolean="true" /></ConfigSet>
  </Config>
  <Notes>Stray tag in notes should be ignored: &lt;ItemSet id="99"&gt;&lt;Slot name="Helmet" itemId="1"/&gt;&lt;/ItemSet&gt;</Notes>
</PathOfBuilding>`;

    const build = xmlToBuild(xml);
    expect(build.activeTreeSpecIndex).toBe(1);
    expect(build.tree.title).toBe('Endgame');
    expect(build.activeItemSetIndex).toBe(1);
    expect(build.equipped['Helmet']).toBe('imp_item_2');
    expect(build.config.usePowerCharges).toBe(true);
    // Phrecia 3_27_alternate Aristocrat nodes (2748 Illicit Gains + 50743 Private Tuition) hydrated into customMods
    expect(build.config.customMods).toContain('40% increased Strength');
    expect(build.config.customMods).toContain('40% increased Intelligence');

    // Legacy PoB XML without <ItemSet> wrappers still parses direct <Slot> children & useSecondWeaponSet
    const legacyXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build className="Witch" level="90" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Default" nodes="1" /></Tree>
  <Skills><Skill enabled="true"><Gem nameSpec="Arc" level="20" quality="0" enabled="true" /></Skill></Skills>
  <Items useSecondWeaponSet="true">
    <Item id="1">Rarity: RARE\nLegacy Wand\nOpal Wand\n+20 to Intelligence</Item>
    <Slot name="Weapon 1" itemId="1" />
  </Items>
  <Config />
</PathOfBuilding>`;
    const legacyBuild = xmlToBuild(legacyXml);
    expect(legacyBuild.equipped['Weapon 1']).toBe('imp_item_1');
    expect(legacyBuild.activeWeaponSet).toBe(2);

    // Phrecia 3_28_alternate Harbinger nodes hydrated into customMods
    const harbXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build className="Witch" ascendClassName="Harbinger" level="95" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Harb" treeVersion="3_28_alternate" nodes="1,39702,3702" /></Tree>
  <Skills><Skill enabled="true"><Gem nameSpec="Frost Blades" level="20" quality="0" enabled="true" /></Skill></Skills>
  <Items />
  <Config />
</PathOfBuilding>`;
    const harbBuild = xmlToBuild(harbXml);
    expect(harbBuild.config.customMods).toContain('Gain 20% of Maximum Mana as Extra Maximum Energy Shield');
    expect(harbBuild.config.customMods).toContain('55% increased Cooldown Recovery Rate');

    // Wave 4V: PoE 1 3.28+ <Skill imbuedSupport="..."> adds Level 1 Imbued Support gem to the skill group
    const imbuedXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build className="Ranger" ascendClassName="Deadeye" level="95" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Default" nodes="1" /></Tree>
  <Skills>
    <Skill enabled="true" slot="Body Armour" imbuedSupport="Spell Echo">
      <Gem nameSpec="Arc" level="20" quality="20" enabled="true" />
    </Skill>
  </Skills>
  <Items />
  <Config />
</PathOfBuilding>`;
    const imbuedBuild = xmlToBuild(imbuedXml);
    expect(imbuedBuild.skills[0]!.gems).toHaveLength(2);
    expect(imbuedBuild.skills[0]!.gems[1]!.gemId).toBe('poe1_sup_spell_echo');
    expect(imbuedBuild.skills[0]!.gems[1]!.level).toBe(1);
    expect(imbuedBuild.skills[0]!.gems[1]!.fromItem).toBe(true);

    // Wave 4W: PoE 1 <Skill groupCount="N"> propagates count to single-gem group & mercenary="true" tags source
    const groupCountMercXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build className="Templar" ascendClassName="Guardian" level="95" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Default" nodes="1" /></Tree>
  <Skills>
    <Skill enabled="true" groupCount="7" includeInFullDPS="true">
      <Gem nameSpec="Arc" level="20" quality="0" enabled="true" />
    </Skill>
    <Skill enabled="true" mercenary="true">
      <Gem nameSpec="Hatred" level="20" quality="0" enabled="true" />
    </Skill>
  </Skills>
  <Items />
  <Config />
</PathOfBuilding>`;
    const gcBuild = xmlToBuild(groupCountMercXml);
    expect(gcBuild.skills[0]!.gems[0]!.count).toBe(7);
    expect(gcBuild.skills[1]!.source).toBe('Mercenary');

    // Wave 5B: Equipped PoE 1 Diamond/Bismuth/Amethyst Flasks populate Master Distiller Have*Flask conditions
    const distillerXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build className="Ranger" ascendClassName="Pathfinder" level="95" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Default" nodes="1" /></Tree>
  <Skills><Skill enabled="true"><Gem nameSpec="Arc" level="20" quality="0" enabled="true" /></Skill></Skills>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: MAGIC
Diamond Flask
    </Item>
    <Item id="2">
Rarity: MAGIC
Bismuth Flask
    </Item>
    <ItemSet id="1">
      <Slot name="Flask 1" itemId="1" />
      <Slot name="Flask 2" itemId="2" />
    </ItemSet>
  </Items>
  <Config />
</PathOfBuilding>`;
    const distillerBuild = xmlToBuild(distillerXml);
    expect(distillerBuild.config.rawInputs?.conditionHaveDiamondFlask).toBe(true);
    expect(distillerBuild.config.rawInputs?.conditionHaveBismuthFlask).toBe(true);
    expect(distillerBuild.config.rawInputs?.conditionHaveAmethystFlask).toBeUndefined();

    // Wave 5E: Explicit <Gem corrupted="true|false"/> preserved on GemInstance (prevents false +1 Corrupted Skill Gems)
    const corruptedGemXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build className="Witch" ascendClassName="Infernalist" level="95" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Default" nodes="1" /></Tree>
  <Skills>
    <Skill enabled="true">
      <Gem nameSpec="Arc" level="21" quality="23" corrupted="false" enabled="true" />
      <Gem nameSpec="Spell Echo" level="20" quality="20" corrupted="true" enabled="true" />
    </Skill>
  </Skills>
  <Items />
  <Config />
</PathOfBuilding>`;
    const corruptedBuild = xmlToBuild(corruptedGemXml);
    expect((corruptedBuild.skills[0]!.gems[0] as unknown as { corrupted?: boolean }).corrupted).toBe(false);
    expect((corruptedBuild.skills[0]!.gems[1] as unknown as { corrupted?: boolean }).corrupted).toBe(true);

    // Wave 6E: buildToPobXml round-trips skillStageCount & corrupted on <Gem> without data loss
    const stageXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build className="Witch" ascendClassName="Occultist" level="95" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Default" nodes="1" /></Tree>
  <Skills>
    <Skill enabled="true">
      <Gem nameSpec="Cyclone" level="20" quality="20" corrupted="true" skillStageCount="6" enabled="true" />
    </Skill>
  </Skills>
  <Items />
  <Config />
</PathOfBuilding>`;
    const parsedStage = xmlToBuild(stageXml);
    expect(parsedStage.skills[0]!.gems[0]!.stageCount).toBe(6);
    const reserialized = buildToPobXml(parsedStage);
    expect(reserialized).toContain('skillStageCount="6"');
    expect(reserialized).toContain('corrupted="true"');
    const roundTripped = xmlToBuild(reserialized);
    expect(roundTripped.skills[0]!.gems[0]!.stageCount).toBe(6);
    expect((roundTripped.skills[0]!.gems[0] as unknown as { corrupted?: boolean }).corrupted).toBe(true);

    // Wave 6I: Out-of-order multi-ConfigSet / SkillSet / ItemSet IDs ("3", "1", "2") select strictly by active ID
    const multiSetXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build className="Witch" ascendClassName="Elementalist" level="95" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Default" nodes="1" /></Tree>
  <Skills activeSkillSet="2">
    <SkillSet id="3" title="Late"><Skill enabled="true"><Gem nameSpec="Fireball" level="20" quality="0" enabled="true" /></Skill></SkillSet>
    <SkillSet id="1" title="Early"><Skill enabled="true"><Gem nameSpec="Cyclone" level="20" quality="0" enabled="true" /></Skill></SkillSet>
    <SkillSet id="2" title="Mid"><Skill enabled="true"><Gem nameSpec="Arc" level="21" quality="20" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="2">
    <Item id="1">Rarity: RARE\nTest Amulet\nOnyx Amulet\n+10 to all Attributes</Item>
    <ItemSet id="3" title="Late" />
    <ItemSet id="1" title="Early" />
    <ItemSet id="2" title="Mid"><Slot name="Amulet" itemId="1" /></ItemSet>
  </Items>
  <Config activeConfigSet="2">
    <ConfigSet id="3" title="Late"><Input name="customMods" string="99% more Damage" /></ConfigSet>
    <ConfigSet id="1" title="Early"><Input name="customMods" string="10% more Damage" /></ConfigSet>
    <ConfigSet id="2" title="Mid"><Input name="customMods" string="25% more Damage" /></ConfigSet>
  </Config>
</PathOfBuilding>`;
    const multiBuild = xmlToBuild(multiSetXml);
    expect(multiBuild.activeSkillSetIndex).toBe(2);
    expect(multiBuild.activeItemSetIndex).toBe(2);
    expect(multiBuild.equipped.Amulet).toBeDefined();
    expect(multiBuild.config.customMods).toBe('25% more Damage');

    // Wave 6K: PoE 2 explicit corrupted="false" on level=21 quality=23 gem decodes strictly as false
    const poe2UncorruptedXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build className="Witch" ascendClassName="Infernalist" level="95" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Default" nodes="1" /></Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true">
        <Gem nameSpec="Comet" level="21" quality="23" corrupted="false" enabled="true" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items />
  <Config />
</PathOfBuilding2>`;
    const poe2Uncorrupted = xmlToBuild(poe2UncorruptedXml);
    const cometGem = poe2Uncorrupted.skills[0]!.gems[0]!;
    expect(cometGem.level).toBe(21);
    expect(cometGem.quality).toBe(23);
    expect((cometGem as unknown as { corrupted?: boolean }).corrupted).toBe(false);

    // Wave 7B: <ConfigSet><Input name="customMods" string="..."/> (with XML-escaped newlines) + <Build><Spectre id="..."/> round-trip
    const spectreCustomXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build className="Templar" ascendClassName="Inquisitor" level="98" mainSocketGroup="1">
    <Spectre id="Metadata/Monsters/LeagueAzmeri/SpecialCorpses/CasterDemonHigh"/>
    <Spectre id="Metadata/Monsters/LeagueAzmeri/SpecialCorpses/KudukuHigh"/>
  </Build>
  <Tree activeSpec="1"><Spec title="Default" nodes="1" /></Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1"><Skill enabled="true"><Gem nameSpec="Arc" level="20" quality="20" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items />
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="customMods" string="You and nearby allies deal 17% more Spell Damage&#10;114% increased Critical Strike Chance against enemies on Consecrated Ground" />
    </ConfigSet>
  </Config>
</PathOfBuilding>`;
    const decodedSpectreBuild = xmlToBuild(spectreCustomXml);
    expect(decodedSpectreBuild.config.customMods).toBe(
      'You and nearby allies deal 17% more Spell Damage\n114% increased Critical Strike Chance against enemies on Consecrated Ground',
    );
    expect(decodedSpectreBuild.config.rawInputs?.spectreIds).toBe(
      'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/CasterDemonHigh,Metadata/Monsters/LeagueAzmeri/SpecialCorpses/KudukuHigh',
    );
    const roundTrippedSpectreXml = buildToPobXml(decodedSpectreBuild);
    expect(roundTrippedSpectreXml).toContain('<Input name="customMods"');
    expect(roundTrippedSpectreXml).toContain('Metadata/Monsters/LeagueAzmeri/SpecialCorpses/CasterDemonHigh');
    const reDecodedSpectre = xmlToBuild(roundTrippedSpectreXml);
    expect(reDecodedSpectre.config.customMods).toBe(decodedSpectreBuild.config.customMods);
    expect(reDecodedSpectre.config.rawInputs?.spectreIds).toBe(decodedSpectreBuild.config.rawInputs?.spectreIds);

    // Issue #10: PoE 1 independent per-Spectre buff toggles (`activeSpectreBuffs` / `disabledSpectreBuffs`) round-trip & emit `<Build><Spectre>`
    const toggledSpectreBuild = {
      ...decodedSpectreBuild,
      config: {
        ...decodedSpectreBuild.config,
        rawInputs: {
          ...(decodedSpectreBuild.config.rawInputs ?? {}),
          activeSpectreBuffs:
            'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AdmiralHigh_,Metadata/Monsters/LeagueAzmeri/SpecialCorpses/OakHigh',
          disabledSpectreBuffs: 'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/KudukuHigh',
        },
      },
    };
    const toggledSpectreXml = buildToPobXml(toggledSpectreBuild);
    // Explicit activeSpectreBuffs must NOT pollute <Build><Spectre> bank entries
    expect(toggledSpectreXml).not.toContain('<Spectre id="Metadata/Monsters/LeagueAzmeri/SpecialCorpses/AdmiralHigh_" />');
    expect(toggledSpectreXml).not.toContain('<Spectre id="Metadata/Monsters/LeagueAzmeri/SpecialCorpses/OakHigh" />');
    expect(toggledSpectreXml).toContain('<Spectre id="Metadata/Monsters/LeagueAzmeri/SpecialCorpses/CasterDemonHigh" />');
    expect(toggledSpectreXml).toContain('name="activeSpectreBuffs"');
    expect(toggledSpectreXml).toContain('name="disabledSpectreBuffs"');
    const reDecodedToggled = xmlToBuild(toggledSpectreXml);
    expect(reDecodedToggled.config.rawInputs?.spectreIds).toBe(
      decodedSpectreBuild.config.rawInputs?.spectreIds,
    );
    expect(reDecodedToggled.config.rawInputs?.activeSpectreBuffs).toBe(
      toggledSpectreBuild.config.rawInputs?.activeSpectreBuffs,
    );
    expect(reDecodedToggled.config.rawInputs?.disabledSpectreBuffs).toBe(
      toggledSpectreBuild.config.rawInputs?.disabledSpectreBuffs,
    );

    // Wave 7D: PoE 2 historical treeVersion="0_3" <WeaponSet1/2> and <AttributeOverride> survive xmlToBuild without being dropped by stub/mismatched trees
    const poe2WsOverrideXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build className="Monk" ascendClassName="Invoker" level="95" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="0.3 Spec" treeVersion="0_3" nodes="61333,4346,15358,61403,2582">
      <WeaponSet1 nodes="61333,4346" />
      <WeaponSet2 nodes="15358" />
      <Overrides>
        <AttributeOverride strNodes="61403" dexNodes="2582" intNodes="" />
      </Overrides>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true"><Gem nameSpec="Flicker Strike" level="20" quality="20" enabled="true" /></Skill></SkillSet></Skills>
  <Items />
  <Config />
</PathOfBuilding2>`;
    const decodedPoe2Ws = xmlToBuild(poe2WsOverrideXml);
    expect(decodedPoe2Ws.tree.weaponSet1NodeIds).toEqual([61333, 4346]);
    expect(decodedPoe2Ws.tree.weaponSet2NodeIds).toEqual([15358]);
    expect(decodedPoe2Ws.tree.allocatedNodeIds).toContain(61403);
    expect(decodedPoe2Ws.tree.allocatedNodeIds).toContain(2582);
    expect(decodedPoe2Ws.tree.attributeOverrides).toEqual({ 61403: 'str', 2582: 'dex' });

    // Wave 7H: 6-Spec build with activeSpec="3" selects Spec #3 ("Mid game") and never leaks tattoo <Overrides> from Spec #5/#6
    const multiSpecOverridesXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build className="Witch" ascendClassName="Elementalist" level="100" mainSocketGroup="1" />
  <Tree activeSpec="3">
    <Spec title="Entering maps" treeVersion="3_28" nodes="1" />
    <Spec title="Early game" treeVersion="3_28" nodes="1" />
    <Spec title="Mid game" treeVersion="3_28" nodes="1,13387">
      <Overrides>
        <Override dn="Runegraft of the Fortress" nodeId="13387">+40% increased Defences</Override>
      </Overrides>
    </Spec>
    <Spec title="Endgame Optional" treeVersion="3_28" nodes="1" />
    <Spec title="Pcharge Stack" treeVersion="3_28" nodes="1,5296">
      <Overrides>
        <Override dn="Tattoo of the Hinekora Warrior" nodeId="5296">3% increased Maximum Energy Shield</Override>
      </Overrides>
    </Spec>
    <Spec title="Uber Pcharge" treeVersion="3_28" nodes="1,5296,39841">
      <Overrides>
        <Override dn="Tattoo of the Hinekora Warrior" nodeId="5296">3% increased Maximum Energy Shield</Override>
        <Override dn="Tattoo of the Hinekora Warrior" nodeId="39841">3% increased Maximum Energy Shield</Override>
      </Overrides>
    </Spec>
  </Tree>
  <Skills activeSkillSet="2">
    <SkillSet id="3" title="Entering maps"><Skill enabled="true"><Gem nameSpec="Winter Orb" level="18" quality="0" enabled="true" /></Skill></SkillSet>
    <SkillSet id="2" title="Mid game"><Skill enabled="true"><Gem nameSpec="Winter Orb" level="21" quality="20" enabled="true" /></Skill></SkillSet>
  </Skills>
  <Items activeItemSet="2"><ItemSet id="3" title="Entering maps" /><ItemSet id="2" title="Mid game" /></Items>
  <Config activeConfigSet="2"><ConfigSet id="3" /><ConfigSet id="2" /></Config>
</PathOfBuilding>`;
    const decodedMultiSpec = xmlToBuild(multiSpecOverridesXml);
    expect(decodedMultiSpec.activeTreeSpecIndex).toBe(2);
    expect(decodedMultiSpec.tree.title).toBe('Mid game');
    expect(Object.keys(decodedMultiSpec.tree.nodeOverrides ?? {})).toEqual(['13387']);
    expect(decodedMultiSpec.treeSpecs?.[5]?.title).toBe('Uber Pcharge');
    expect(Object.keys(decodedMultiSpec.treeSpecs?.[5]?.nodeOverrides ?? {})).toEqual(['5296', '39841']);
  });

  it('Issue #11: round-trips activeAnimateGuardianItems & animateGuardianEnableBuffs cleanly in PoE 1 XML', () => {
    const baseXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build className="Ranger" ascendClassName="Deadeye" level="95" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" nodes="50459" /></Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" slot="Boots">
        <Gem nameSpec="Animate Guardian" level="21" quality="20" enabled="true" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1" /></Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="activeAnimateGuardianItems" string="kingmaker,crown_of_the_tyrant_green,garb_of_the_ephemeral,legacy_of_fury" />
      <Input name="animateGuardianEnableBuffs" boolean="false" />
    </ConfigSet>
  </Config>
</PathOfBuilding>`;
    const decoded = xmlToBuild(baseXml);
    expect(decoded.config.rawInputs?.activeAnimateGuardianItems).toBe(
      'kingmaker,crown_of_the_tyrant_green,garb_of_the_ephemeral,legacy_of_fury',
    );
    expect(decoded.config.rawInputs?.animateGuardianEnableBuffs).toBe(false);

    const reencoded = buildToPobXml(decoded);
    const roundTripped = xmlToBuild(reencoded);
    expect(roundTripped.config.rawInputs?.activeAnimateGuardianItems).toBe(
      'kingmaker,crown_of_the_tyrant_green,garb_of_the_ephemeral,legacy_of_fury',
    );
    expect(roundTripped.config.rawInputs?.animateGuardianEnableBuffs).toBe(false);
  });

  it('propagates legacy group-level skillMineCount to mine gems while honoring explicit per-gem zero', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <Build className="Templar" ascendClassName="Inquisitor" level="95" mainSocketGroup="1" />
  <Tree activeSpec="1"><Spec title="Default" treeVersion="3_30" nodes="" /></Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" label="Main">
        <Gem nameSpec="Arc" level="20" quality="0" enabled="true" />
      </Skill>
      <Skill enabled="true" label="Legacy Mine" skillMineCount="18">
        <Gem nameSpec="Fireball" level="20" quality="0" enabled="true" />
      </Skill>
      <Skill enabled="true" label="Explicit Zero Mine" skillMineCount="18">
        <Gem nameSpec="Fireball" level="20" quality="0" enabled="true" skillMineCount="0" />
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1" /></Items>
  <Config activeConfigSet="1"><ConfigSet id="1" /></Config>
</PathOfBuilding>`;
    const decoded = xmlToBuild(xml);
    expect(decoded.skills[1]?.gems[0]?.mineCount).toBe(18);
    expect(decoded.skills[2]?.gems[0]?.mineCount).toBe(0);
  });
});

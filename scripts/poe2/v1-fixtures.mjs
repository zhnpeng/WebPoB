import { deflateSync } from 'node:zlib';

export const LOCALES = ['en', 'zh-CN', 'zh-TW'];
export const WARBANDS = {
  19007: [15234, 15479, 29066, 52449],
  19993: [26959, 38214, 40578, 54987],
  20051: [2349, 5252, 9029, 62321],
};
export const WARBAND_PATH = [50986, 62386, 42459, 635];

export function restoreFixture(version) {
  if (!['1_0', '0_5'].includes(version)) throw new Error('Unsupported regression fixture version');
  const common = [54447,4739,22419,18407,47555,53697,3041,59795,10156,6744,49357,32194,55933,22558,51052,22616,17468,53405,27373,16725,36629,51921,13241,48670,51299,35265];
  const tree = { title: 'Version control', treeVersion: version, allocatedNodeIds: [...common, ...(version === '1_0' ? [31903,34747,151] : [6274,56567,151])],
    weaponSet1NodeIds: [], weaponSet2NodeIds: [], weaponSet3NodeIds: [], masteryEffects: {} };
  return { id: `synthetic-poe2-${version}`, name: 'Synthetic version regression', game: 'poe2', level: 90,
    classId: 'Sorceress', ascendancyId: '', activeWeaponSet: 1, tree,
    treeSpecs: [tree], activeTreeSpecIndex: 0, skills: [], mainSkillGroupId: '', items: {}, equipped: {},
    config: { enemyLevel: 1, enemyIsBoss: 'None', customMods: '' }, notes: '' };
}

export function fixtureXml({ classId = 'Duelist', ascendancy = 'Knight', nodes = [50986],
  historicalSpec = false, gem = '', level = 1, variant = '' } = {}) {
  const spec = (version, title) => `<Spec title="${title}" treeVersion="${version}" nodes="${nodes.join(',')}"${variant ? ` webpobVariantEffects="{635,${variant}}"` : ''}/>`;
  return `<PathOfBuilding2><Build level="90" className="${classId}" ascendClassName="${ascendancy}" mainSocketGroup="1"/>
    <Tree activeSpec="${historicalSpec ? 2 : 1}">${historicalSpec ? spec('0_5', 'Historical control') : ''}${spec('1_0', 'Current control')}</Tree>
    <Skills>${gem ? `<Skill enabled="true" mainActiveSkill="1" label="Scaling control"><Gem nameSpec="${gem}" level="${level}" quality="0" enabled="true"/></Skill>` : ''}</Skills>
    ${gem === 'Sword Slash' ? '<Items><Item id="1">Rarity: Normal\nKopis\n--------\nPhysical Damage: 30-56\nCritical Hit Chance: 8.00%\nAttacks per Second: 1.40\n--------</Item><Slot name="Weapon 1" itemId="1"/></Items>' : ''}
    <Config><Input name="enemyLevel" number="1"/><Input name="enemyEvasion" number="0"/></Config></PathOfBuilding2>`;
}

export function pobCode(xml) {
  if (!xml.includes('<PathOfBuilding2>') || !xml.includes('treeVersion="1_0"')) throw new Error('Expected current PoE 2 XML');
  return deflateSync(Buffer.from(xml)).toString('base64url');
}

export function conduitFixtureXml() {
  return fixtureXml({ classId: 'Shadow', ascendancy: 'Assassin', nodes: [44683], gem: 'Conduit' })
    .replace('</Skills>', `</Skills><Items><Item id="1">Item Class: Rings
Rarity: Rare
Namespace Control
Iron Ring
--------
+1 to Level of all Conduit Skills
Passives in radius of Conduit can be Allocated without being connected to your tree
</Item><Slot name="Ring 1" itemId="1"/></Items>`);
}

/** Self-contained Manifold Master fixture: each set has a distinct sword in authentic PoB2 XML format. */
export function weaponSet3FixtureXml() {
  const sword = (id, name, minAdd, maxAdd, strength) => `<Item id="${id}">Rarity: RARE
${name}
Kopis
Implicits: 0
Adds ${minAdd} to ${maxAdd} Physical Damage
+${strength} to Strength
</Item>`;
  return `<PathOfBuilding2>
    <Build level="90" className="Duelist" ascendClassName="Master at Arms" mainSocketGroup="1"/>
    <Tree activeSpec="1"><Spec title="Manifold Master control" treeVersion="1_0" nodes="50986,62386,34463,50042">
      <WeaponSet1 nodes=""/><WeaponSet2 nodes=""/><WeaponSet3 nodes="59915"/>
    </Spec></Tree>
    <Skills>
      <Skill enabled="true" mainActiveSkill="1" label="Main Sword" set1="true" set2="true" set3="true">
        <Gem nameSpec="Sword Slash" level="1" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" label="Set III Exclusive" set1="false" set2="false" set3="true">
        <Gem nameSpec="Sword Slash" level="1" quality="0" enabled="true"/>
      </Skill>
      <Skill enabled="true" mainActiveSkill="1" label="Set I Exclusive" set1="true" set2="false" set3="false">
        <Gem nameSpec="Sword Slash" level="1" quality="0" enabled="true"/>
      </Skill>
    </Skills>
    <Items activeItemSet="1" weaponSet="3">
      ${sword(1, 'First Control', 10, 20, 10)}
      ${sword(2, 'Second Control', 35, 55, 30)}
      ${sword(3, 'Third Control', 90, 140, 80)}
      <ItemSet id="1" weaponSet="3">
        <Slot name="Weapon 1" itemId="1"/><Slot name="Weapon 1 Swap" itemId="2"/><Slot name="Weapon 1 Set 3" itemId="3"/>
      </ItemSet>
    </Items>
    <Config><Input name="enemyLevel" number="1"/><Input name="enemyEvasion" number="0"/></Config>
  </PathOfBuilding2>`;
}

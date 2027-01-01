import { describe, expect, it } from 'vitest';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';

function poe2Xml(items: string, buildAttrs = ''): string {
  return `<PathOfBuilding2>
    <Build level="90" className="Warrior" ${buildAttrs} />
    ${items}
  </PathOfBuilding2>`;
}

function itemTags(xml: string): string[] {
  return xml.match(/<ItemSet\b[^>]*>|<Items\b[^>]*>/g) ?? [];
}

describe('PoE 2 numeric weapon-set XML compatibility', () => {
  it('imports and round-trips v0.25 Set II with legacy compatibility attributes', () => {
    const build = xmlToBuild(poe2Xml('<Items weaponSet="2"><ItemSet id="1" weaponSet="2" /></Items>'));
    expect(build.activeWeaponSet).toBe(2);
    expect(build.itemSets?.[0]?.weaponSet).toBe(2);
    const xml = buildToPobXml(build);
    for (const tag of itemTags(xml)) {
      expect(tag).toContain('weaponSet="2"');
      expect(tag).toContain('useSecondWeaponSet="true"');
    }
    const restored = xmlToBuild(xml);
    expect(restored.activeWeaponSet).toBe(2);
    expect(restored.itemSets?.[0]?.weaponSet).toBe(2);
  });

  it('imports native Set III equipment, nodes and skills across switches and round-trips', () => {
    const build = xmlToBuild(poe2Xml(`<Items weaponSet="3">
      <Item id="1">Rarity: NORMAL
Crude Club</Item>
      <Item id="2">Rarity: NORMAL
Splintered Tower Shield</Item>
      <ItemSet id="1" weaponSet="3">
        <Slot name="Weapon 1 Set 3" itemId="1" />
        <Slot name="Weapon 2 Set 3" itemId="2" />
      </ItemSet>
    </Items>
    <Tree><Spec nodes="51000,51003" webpobAllocationOrder="51003,51000">
      <WeaponSet3 nodes="51003" />
    </Spec></Tree>
    <Skills><Skill set1="false" set2="false" set3="true"><Gem nameSpec="Spark" /></Skill></Skills>`));
    expect(build.activeWeaponSet).toBe(3);
    expect(build.itemSets?.[0]?.weaponSet).toBe(3);
    expect(build.itemSets?.[0]?.rawWeaponSet).toBeUndefined();
    expect(build.equipped).toMatchObject({ 'Weapon 1 Set 3': 'imp_item_1', 'Weapon 2 Set 3': 'imp_item_2' });
    for (const active of [3, 1, 3, 2, 3] as const) {
      build.activeWeaponSet = active;
      const xml = buildToPobXml(build);
      for (const tag of itemTags(xml)) {
        expect(tag).toContain(`weaponSet="${active}"`);
        expect(tag).toContain(`useSecondWeaponSet="${active === 2}"`);
      }
      expect(xml).toContain('<WeaponSet3 nodes="51003" />');
      expect(xml).toContain('weaponSet3Nodes="51003"');
      expect(xml).toContain('webpobAllocationOrder="51003,51000"');
      expect(xml).not.toContain('<WeaponSet1');
      expect(xml).not.toContain('<WeaponSet2');
      const restored = xmlToBuild(xml);
      expect(restored.activeWeaponSet).toBe(active);
      expect(restored.itemSets?.[0]?.weaponSet).toBe(active);
      expect(restored.itemSets?.[0]?.rawWeaponSet).toBeUndefined();
      expect(restored.equipped).toEqual(build.equipped);
      expect(restored.tree.weaponSet3NodeIds).toEqual([51003]);
      expect(restored.tree.allocatedNodeIds).not.toContain(51003);
      expect(restored.tree.allocationOrder).toEqual([51003, 51000]);
      expect(restored.skills[0]?.weaponSets).toEqual([3]);
    }
  });

  it.each(['true', 'false'])('imports legacy useSecondWeaponSet="%s" and exports both formats', legacy => {
    const expected = legacy === 'true' ? 2 : 1;
    const build = xmlToBuild(poe2Xml(`<Items useSecondWeaponSet="${legacy}"><ItemSet id="1" useSecondWeaponSet="${legacy}" /></Items>`));
    expect(build.activeWeaponSet).toBe(expected);
    expect(build.itemSets?.[0]?.weaponSet).toBe(expected);
    const xml = buildToPobXml(build);
    expect(itemTags(xml)[0]).toContain(`weaponSet="${expected}" useSecondWeaponSet="${legacy}"`);
    expect(itemTags(xml)[1]).toContain(`weaponSet="${expected}"`);
    const restored = xmlToBuild(xml);
    expect(restored.activeWeaponSet).toBe(expected);
    expect(restored.itemSets?.[0]?.weaponSet).toBe(expected);
  });

  it('preserves all loadouts when exporting and switching the active ItemSet', () => {
    const build = xmlToBuild(poe2Xml(`<Items activeItemSet="2">
      <ItemSet id="1" weaponSet="1" />
      <ItemSet id="2" weaponSet="2" />
      <ItemSet id="3" weaponSet="3" />
    </Items>`));
    expect(build.activeItemSetIndex).toBe(1);
    expect(build.activeWeaponSet).toBe(2);
    const expected = [
      { id: '1', weaponSet: 1 },
      { id: '2', weaponSet: 2 },
      { id: '3', weaponSet: 3 },
    ];
    expect(build.itemSets).toMatchObject(expected);
    const restored = xmlToBuild(buildToPobXml(build));
    expect(restored.activeItemSetIndex).toBe(1);
    expect(restored.activeWeaponSet).toBe(2);
    expect(restored.itemSets).toMatchObject(expected);

    // The store synchronizes the supported active weapon set when selecting a loadout.
    restored.activeItemSetIndex = 2;
    restored.activeWeaponSet = 3;
    const switched = xmlToBuild(buildToPobXml(restored));
    expect(switched.activeItemSetIndex).toBe(2);
    expect(switched.activeWeaponSet).toBe(3);
    expect(switched.itemSets).toMatchObject(expected);
  });

  it('exports an explicit switch from Set II to Set I over stale per-loadout metadata', () => {
    const build = xmlToBuild(poe2Xml('<Items weaponSet="2"><ItemSet id="1" weaponSet="2" /></Items>'));
    build.activeWeaponSet = 1;
    const xml = buildToPobXml(build);
    for (const tag of itemTags(xml)) expect(tag).toContain('weaponSet="1"');
    expect(xml).not.toContain('useSecondWeaponSet="true"');
    const restored = xmlToBuild(xml);
    expect(restored.activeWeaponSet).toBe(1);
    expect(restored.itemSets?.[0]?.weaponSet).toBe(1);
  });

  it.each([1, 2])('exports switching away from Set III to Set %i without pass-through metadata', active => {
    const build = xmlToBuild(poe2Xml('<Items weaponSet="3"><ItemSet id="1" weaponSet="3" /></Items>'));
    build.activeWeaponSet = active as 1 | 2;
    const xml = buildToPobXml(build);
    for (const tag of itemTags(xml)) expect(tag).toContain(`weaponSet="${active}"`);
    const restored = xmlToBuild(xml);
    expect(restored.activeWeaponSet).toBe(active);
    expect(restored.itemSets?.[0]?.rawWeaponSet).toBeUndefined();
  });

  it.each([1, 2, 3, 4])('inherits numeric Set %i from Items, including legacy XML without ItemSet wrappers', raw => {
    for (const children of ['', '<ItemSet id="1" />']) {
      const build = xmlToBuild(poe2Xml(`<Items weaponSet="${raw}">${children}</Items>`));
      expect(build.activeWeaponSet).toBe(raw <= 3 ? raw : 1);
      expect(build.itemSets?.[0]?.weaponSet).toBe(raw <= 3 ? raw : 1);
      expect(build.itemSets?.[0]?.rawWeaponSet).toBe(raw > 3 ? raw : undefined);
      expect(xmlToBuild(buildToPobXml(build)).itemSets).toEqual(build.itemSets);
    }
  });

  it.each([
    ['weaponSet="1" useSecondWeaponSet="true"', 1],
    ['weaponSet="2" useSecondWeaponSet="false"', 2],
    ['weaponSet="3" useSecondWeaponSet="true"', 3],
    ['weaponSet="0" useSecondWeaponSet="true"', 2],
    ['weaponSet="-1" useSecondWeaponSet="true"', 2],
    ['weaponSet="1.5" useSecondWeaponSet="true"', 2],
    ['weaponSet="invalid" useSecondWeaponSet="false"', 1],
    ['weaponSet="Infinity" useSecondWeaponSet="true"', 2],
    ['useSecondWeaponSet="false"', 1],
  ])('resolves ItemSet attributes %s before the Items fallback', (attrs, expected) => {
    const build = xmlToBuild(poe2Xml(`<Items weaponSet="2"><ItemSet id="1" ${attrs} /></Items>`));
    expect(build.activeWeaponSet).toBe(expected);
    expect(build.itemSets?.[0]?.weaponSet).toBe(expected);
  });

  it.each([1, 2, 3])('gives explicit Build activeWeaponSet="%i" priority over ItemSet and Items', active => {
    const other = active === 2 ? 1 : 2;
    const build = xmlToBuild(poe2Xml(`<Items weaponSet="${other}"><ItemSet id="1" weaponSet="${other}" /></Items>`, `activeWeaponSet="${active}"`));
    expect(build.activeWeaponSet).toBe(active);
    expect(build.itemSets?.[0]?.weaponSet).toBe(other);
  });

  it('defaults to Set I when neither numeric nor legacy attributes are present', () => {
    expect(xmlToBuild(poe2Xml('<Items><ItemSet id="1" /></Items>')).activeWeaponSet).toBe(1);
  });

  it('exports the PoE 1 swap flag independently of PoE 2 numeric weapon sets', () => {
    const build = xmlToBuild(`<PathOfBuilding>
      <Build level="90" className="Marauder" />
      <Items><ItemSet id="1" useSecondWeaponSet="true" /></Items>
    </PathOfBuilding>`);
    expect(build.game).toBe('poe1');
    expect(build.activeWeaponSet).toBe(2);
    expect(build.itemSets).toBeUndefined();
    const xml = buildToPobXml(build);
    expect(itemTags(xml)).toHaveLength(2);
    for (const tag of itemTags(xml)) {
      expect(tag).not.toContain('weaponSet=');
      expect(tag).toContain('useSecondWeaponSet="true"');
    }
    const restored = xmlToBuild(xml);
    expect(restored.game).toBe('poe1');
    expect(restored.activeWeaponSet).toBe(2);
    expect(restored.itemSets).toBeUndefined();
    restored.activeWeaponSet = 1;
    const first = buildToPobXml(restored);
    for (const tag of itemTags(first)) {
      expect(tag).not.toContain('weaponSet=');
      expect(tag).not.toContain('useSecondWeaponSet="true"');
    }
    expect(xmlToBuild(first).activeWeaponSet).toBe(1);
  });
});

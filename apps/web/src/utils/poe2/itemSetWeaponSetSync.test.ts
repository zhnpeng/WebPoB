import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '@webpob/core';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { registerTreeData } from '@webpob/data';
import { createEmptyCalcOutput } from '../emptyCalcOutput';

const pickBestSkillMock = vi.hoisted(() => vi.fn());

vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
  calculateBatchInWorker: vi.fn(async () => ({})),
  computeHeatmapInWorker: vi.fn(),
  computeNodePowerInWorker: vi.fn(),
  warmCalcWorker: vi.fn(),
  pickBestSkillInWorker: pickBestSkillMock,
}));

import { migrateLegacyWeaponSet3Build, useWebPobStore } from '../../store/useWebPobStore';

const MULTI_SET_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Duelist" ascendClassName="Master at Arms" mainSocketGroup="1" />
  <Tree activeSpec="1">
    <Spec title="Default" treeVersion="1_0" classId="4" ascendClassId="1" nodes="50459" />
  </Tree>
  <Skills activeSkillSet="1"><SkillSet id="1" /></Skills>
  <Items activeItemSet="2" weaponSet="2">
    <ItemSet id="1" title="Clear" weaponSet="1" />
    <ItemSet id="2" title="Boss" weaponSet="2" />
    <ItemSet id="3" title="Third" weaponSet="3" />
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1" /></Config>
</PathOfBuilding2>`;

describe('PoE 2 ItemSet weaponSet store synchronization', () => {
  beforeEach(() => {
    pickBestSkillMock.mockReset();
    registerTreeData({
      game: 'poe2',
      version: '1_0',
      isOfficialFull: true,
      nodes: {
        50459: { id: 50459, name: { en: 'Start', zh: '起点' }, kind: 'start', x: 0, y: 0, stats: [], adjacent: [] },
      },
      classStartNodeIds: { Duelist: 50459 },
    });
    const imported = xmlToBuild(MULTI_SET_XML);
    expect(imported.itemSets?.[2]).toMatchObject({ weaponSet: 3 });
    expect(imported.itemSets?.[2]?.rawWeaponSet).toBeUndefined();
    useWebPobStore.setState({
      build: imported,
      calc: createEmptyCalcOutput(imported),
      calcReady: true,
      dataLoading: false,
      past: [],
      future: [],
    });
  });

  it('switches activeWeaponSet with ItemSet selection and supports native Set III until explicitly overridden', () => {
    const store = useWebPobStore.getState();
    expect(store.build.activeWeaponSet).toBe(2);
    expect(store.build.activeItemSetIndex).toBe(1);

    // Switch to ItemSet 1 (weaponSet=1)
    store.switchItemSet(0);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(1);

    // Native Set III is selected directly and exports without passthrough metadata.
    store.switchItemSet(2);
    let cur = useWebPobStore.getState().build;
    expect(cur.activeWeaponSet).toBe(3);
    expect(cur.itemSets?.[2]?.weaponSet).toBe(3);
    expect(cur.itemSets?.[2]?.rawWeaponSet).toBeUndefined();
    expect(buildToPobXml(cur)).toContain('<ItemSet id="3" title="Third" weaponSet="3" useSecondWeaponSet="false">');

    // Explicitly selecting Weapon Set II clears rawWeaponSet so re-export writes weaponSet="2"
    useWebPobStore.getState().setBuildMeta({ activeWeaponSet: 2 });
    cur = useWebPobStore.getState().build;
    expect(cur.activeWeaponSet).toBe(2);
    expect(cur.itemSets?.[2]?.weaponSet).toBe(2);
    expect(cur.itemSets?.[2]?.rawWeaponSet).toBeUndefined();
    const reimported = xmlToBuild(buildToPobXml(cur));
    expect(reimported.activeWeaponSet).toBe(2);
    expect(reimported.itemSets?.[2]?.weaponSet).toBe(2);
    expect(reimported.itemSets?.[2]?.rawWeaponSet).toBeUndefined();
  });


  it('preserves unknown Set IV on switch and clone, then clears it on explicit native selection', () => {
    const initial = useWebPobStore.getState().build;
    initial.itemSets!.push({ id: '4', title: 'Future', equipped: {}, weaponSet: 1, rawWeaponSet: 4 });
    useWebPobStore.getState().switchItemSet(3);
    useWebPobStore.getState().addItemSet('Future clone');
    let current = useWebPobStore.getState().build;
    expect(current.activeWeaponSet).toBe(1);
    expect(current.itemSets?.[3]?.rawWeaponSet).toBe(4);
    expect(current.itemSets?.[4]?.rawWeaponSet).toBe(4);
    expect(buildToPobXml(current)).toContain('title="Future clone" weaponSet="4"');
    useWebPobStore.getState().setBuildMeta({ activeWeaponSet: 3 });
    current = useWebPobStore.getState().build;
    expect(current.activeWeaponSet).toBe(3);
    expect(current.itemSets?.[4]).toMatchObject({ weaponSet: 3 });
    expect(current.itemSets?.[4]?.rawWeaponSet).toBeUndefined();
    useWebPobStore.getState().switchItemSet(0);
    useWebPobStore.getState().switchItemSet(4);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(3);
  });

  it('persists best-DPS weaponSet selection into the active ItemSet across switch, clone, and delete', async () => {
    const store = useWebPobStore.getState();
    store.switchItemSet(0);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(1);
    store.addSkillGroup();
    const activeSkillId = useWebPobStore.getState().build.skills[0]!.id;
    const baseBuild = useWebPobStore.getState().build;
    pickBestSkillMock.mockResolvedValueOnce({
      changed: true,
      mainSkillGroupId: activeSkillId,
      activeWeaponSet: 2,
      totalDps: 25000,
      output: createEmptyCalcOutput({ ...baseBuild, activeWeaponSet: 2 }),
    });

    await useWebPobStore.getState().autoPickBestDpsSkill();
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(2);
    expect(useWebPobStore.getState().build.itemSets?.[0]?.weaponSet).toBe(2);

    // Switching away to ItemSet 3 and returning to ItemSet 1 preserves Set II.
    useWebPobStore.getState().switchItemSet(2);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(3);
    useWebPobStore.getState().switchItemSet(0);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(2);

    // Cloning ItemSet 1 carries Set II; deleting the clone moves to index 2 (Third, Set III), and returning to index 0 still preserves Set II.
    useWebPobStore.getState().addItemSet('Clone', true);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(2);
    expect(useWebPobStore.getState().build.itemSets?.[0]?.weaponSet).toBe(2);
    expect(useWebPobStore.getState().build.itemSets?.[3]?.weaponSet).toBe(2);
    useWebPobStore.getState().deleteItemSet(3);
    expect(useWebPobStore.getState().build.activeItemSetIndex).toBe(2);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(3);
    useWebPobStore.getState().switchItemSet(0);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(2);
  });

  it('preserves explicit <Build activeWeaponSet> choice on active ItemSet when switching away and back', () => {
    const divergentXml = MULTI_SET_XML.replace(
      'mainSocketGroup="1" />',
      'mainSocketGroup="1" activeWeaponSet="2" />',
    ).replace('activeItemSet="2" weaponSet="2"', 'activeItemSet="1" weaponSet="1"');
    const imported = xmlToBuild(divergentXml);
    expect(imported.activeWeaponSet).toBe(2);
    useWebPobStore.setState({ build: imported, calc: createEmptyCalcOutput(imported), calcReady: true });
    useWebPobStore.getState().switchItemSet(2);
    expect(useWebPobStore.getState().build.itemSets?.[0]?.weaponSet).toBe(2);
    useWebPobStore.getState().switchItemSet(0);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(2);
  });

  it('migrates persisted legacy rawWeaponSet: 3 item sets (active & inactive) without losing Set III or Set IV', () => {
    const base = useWebPobStore.getState().build;
    const legacyPersisted: Build = {
      ...base,
      activeWeaponSet: 1,
      activeItemSetIndex: 0,
      itemSets: [
        { id: '1', title: 'Legacy Active Third', equipped: {}, weaponSet: 1, rawWeaponSet: 3 },
        { id: '2', title: 'Second', equipped: {}, weaponSet: 2 },
        { id: '3', title: 'Legacy Inactive Third', equipped: {}, weaponSet: 1, rawWeaponSet: 3 },
        { id: '4', title: 'Future Fourth', equipped: {}, weaponSet: 1, rawWeaponSet: 4 },
      ],
    };
    const migrated = migrateLegacyWeaponSet3Build(legacyPersisted);
    expect(migrated.changed).toBe(true);
    expect(migrated.build.activeWeaponSet).toBe(3);
    expect(migrated.build.itemSets?.[0]).toMatchObject({ weaponSet: 3 });
    expect(migrated.build.itemSets?.[0]?.rawWeaponSet).toBeUndefined();
    expect(migrated.build.itemSets?.[2]).toMatchObject({ weaponSet: 3 });
    expect(migrated.build.itemSets?.[2]?.rawWeaponSet).toBeUndefined();
    expect(migrated.build.itemSets?.[3]).toMatchObject({ weaponSet: 1, rawWeaponSet: 4 });

    // Even if an unmigrated legacy build enters store actions directly, switching & cloning preserve Set III and Set IV.
    useWebPobStore.setState({ build: legacyPersisted, calc: createEmptyCalcOutput(legacyPersisted), calcReady: true });
    useWebPobStore.getState().switchItemSet(1);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(2);
    expect(useWebPobStore.getState().build.itemSets?.[0]).toMatchObject({ weaponSet: 3 });
    expect(useWebPobStore.getState().build.itemSets?.[0]?.rawWeaponSet).toBeUndefined();
    useWebPobStore.getState().switchItemSet(0);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(3);
    useWebPobStore.getState().addItemSet('Cloned Legacy Third', true);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(3);
    expect(useWebPobStore.getState().build.itemSets?.at(-1)).toMatchObject({ weaponSet: 3 });
    useWebPobStore.getState().switchItemSet(2);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(3);
    useWebPobStore.getState().switchItemSet(3);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(1);
    expect(useWebPobStore.getState().build.itemSets?.[3]?.rawWeaponSet).toBe(4);
    expect(buildToPobXml(useWebPobStore.getState().build)).toContain('title="Legacy Active Third" weaponSet="3"');
    expect(buildToPobXml(useWebPobStore.getState().build)).toContain('title="Future Fourth" weaponSet="4"');
  });
});

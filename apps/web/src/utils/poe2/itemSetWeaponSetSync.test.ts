import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '@webpob/core';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { createEmptyCalcOutput } from '../emptyCalcOutput';

vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async (build: Build) => createEmptyCalcOutput(build)),
  calculateBatchInWorker: vi.fn(async () => ({})),
  computeHeatmapInWorker: vi.fn(),
  computeNodePowerInWorker: vi.fn(),
  warmCalcWorker: vi.fn(),
  pickBestSkillInWorker: vi.fn(),
}));

import { useWebPobStore } from '../../store/useWebPobStore';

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
    const imported = xmlToBuild(MULTI_SET_XML);
    useWebPobStore.setState({
      build: imported,
      calc: createEmptyCalcOutput(imported),
      calcReady: true,
      dataLoading: false,
      past: [],
      future: [],
    });
  });

  it('switches activeWeaponSet with ItemSet selection and preserves Set III metadata until explicitly overridden', () => {
    const store = useWebPobStore.getState();
    expect(store.build.activeWeaponSet).toBe(2);
    expect(store.build.activeItemSetIndex).toBe(1);

    // Switch to ItemSet 1 (weaponSet=1)
    store.switchItemSet(0);
    expect(useWebPobStore.getState().build.activeWeaponSet).toBe(1);

    // Switch to ItemSet 3 (rawWeaponSet=3) -> runtime stays safe at 1, rawWeaponSet=3 preserved in export
    store.switchItemSet(2);
    let cur = useWebPobStore.getState().build;
    expect(cur.activeWeaponSet).toBe(1);
    expect(cur.itemSets?.[2]?.rawWeaponSet).toBe(3);
    expect(buildToPobXml(cur)).toContain('<ItemSet id="3" title="Third" weaponSet="3">');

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
});

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '@webpob/core';
import {
  hydrateCompactTree,
  registerBaseItems,
  registerClassesData,
  registerGemsData,
  registerTreeData,
  setLatestTreeVersion,
} from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { discoverGrantedSkills, isSkillGroupValidForActiveWeaponSet } from '@webpob/calc';

vi.mock('../../workers/calcWorkerClient', () => ({
  calculateBuildInWorker: vi.fn(async () => ({})),
  pickBestSkillInWorker: vi.fn(async () => null),
  warmCalcWorker: vi.fn(),
}));

const readJson = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../../public/data/${name}`, import.meta.url), 'utf8'));

let store: typeof import('../../store/useWebPobStore').useWebPobStore;

beforeAll(async () => {
  registerBaseItems(readJson('poe2-bases.json'));
  registerGemsData('poe2', readJson('poe2-gems.json'));
  registerClassesData('poe2', readJson('poe2-classes.json'));
  registerTreeData(hydrateCompactTree(readJson('poe2-tree-1_0.json')));
  setLatestTreeVersion('poe2', '1_0');
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  });
  ({ useWebPobStore: store } = await import('../../store/useWebPobStore'));
});

beforeEach(() => {
  localStorage.removeItem('webpob_state_v1');
});

function twoTidebreakersXml(pairedSkillSets: boolean): string {
  const skillSetsXml = pairedSkillSets
    ? `    <SkillSet id="1" title="Loadout 1">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Spark" set1="true" set2="true" set3="true">
        <Gem gemId="poe2_spark" nameSpec="Spark" level="20" quality="0" enabled="true" />
      </Skill>
    </SkillSet>
    <SkillSet id="2" title="Loadout 2">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Spark" set1="true" set2="true" set3="true">
        <Gem gemId="poe2_spark" nameSpec="Spark" level="20" quality="0" enabled="true" />
      </Skill>
    </SkillSet>`
    : `    <SkillSet id="1" title="Default">
      <Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Spark" set1="true" set2="true" set3="true">
        <Gem gemId="poe2_spark" nameSpec="Spark" level="20" quality="0" enabled="true" />
      </Skill>
    </SkillSet>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1" />
  <Tree activeSpec="1">
    <Spec title="Warrior" treeVersion="1_0" classId="5" classInternalId="5" ascendClassId="0" nodes="44683" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
${skillSetsXml}
  </Skills>
  <Items activeItemSet="1" weaponSet="1" useSecondWeaponSet="false">
    <Item id="1">
Rarity: UNIQUE
Tidebreaker
Pointed Maul
Implicits: 1
Grants Skill: Level 10 Anchor Drop
+15 to Strength
    </Item>
    <Item id="2">
Rarity: UNIQUE
Tidebreaker
Pointed Maul
Implicits: 1
Grants Skill: Level 10 Anchor Drop
+25 to Strength
    </Item>
    <ItemSet id="1" title="Loadout 1" weaponSet="1" useSecondWeaponSet="false">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
    <ItemSet id="2" title="Loadout 2" weaponSet="1" useSecondWeaponSet="false">
      <Slot name="Weapon 1" itemId="2" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1" /></Config>
</PathOfBuilding2>`;
}

describe('store granted-skill linking across ItemSets and SkillSets (#3074)', () => {
  it('captures sourceItemId on Link Supports, keeps supports across ItemSet/SkillSet switches, allows linking the second item independently, and pins legacy slot-only groups before switching', () => {
    // 1) Single-SkillSet flow: link Tidebreaker 1 via store -> switchItemSet(1) BEFORE any XML round trip -> export
    const singleImported = xmlToBuild(twoTidebreakersXml(false));
    store.setState({ build: singleImported, past: [], future: [] });
    const cand1 = discoverGrantedSkills(store.getState().build).find((c) => c.skillNameRaw === 'Anchor Drop')!;
    expect(cand1).toBeDefined();
    expect(cand1.sourceItemId).toBe('imp_item_1');

    // Call WITHOUT explicit sourceItemId to exercise the store fallback (`cur.equipped[slot]`) too.
    store.getState().addGrantedSkillGroup({
      label: cand1.skillNameRaw,
      gemId: cand1.gem!.id,
      level: cand1.level,
      source: cand1.sourceTag,
      slot: cand1.slot,
      weaponSets: cand1.weaponSets,
    });
    const linked1 = store.getState().build.skills.find((g) => g.source === cand1.sourceTag)!;
    expect(linked1.sourceItemId).toBe('imp_item_1');
    store.getState().addGemToGroup(linked1.id, 'poe2_minionpactsupport');

    // Duplicate click on Loadout 1 must not add a second group.
    store.getState().addGrantedSkillGroup({
      label: cand1.skillNameRaw,
      gemId: cand1.gem!.id,
      level: cand1.level,
      source: cand1.sourceTag,
      slot: cand1.slot,
      weaponSets: cand1.weaponSets,
    });
    expect(store.getState().build.skills).toHaveLength(2);

    // Switch to Loadout 2 before any XML round trip.
    store.getState().switchItemSet(1);
    const afterSingleSwitch = store.getState().build;
    expect(afterSingleSwitch.skills).toHaveLength(2);
    const preserved1 = afterSingleSwitch.skills.find((g) => g.id === linked1.id)!;
    expect(preserved1.sourceItemId).toBe('imp_item_1');
    expect(preserved1.gems).toHaveLength(2);

    const singleExportXml = buildToPobXml(afterSingleSwitch);
    expect(singleExportXml).toContain('source="Item:1:Tidebreaker, Pointed Maul"');
    expect(singleExportXml).not.toContain('source="Item:2:Tidebreaker, Pointed Maul"');

    // Loadout 2's Tidebreaker (`imp_item_2`) must be discoverable as unlinked and linkable independently!
    const cand2 = discoverGrantedSkills(afterSingleSwitch).find((c) => c.skillNameRaw === 'Anchor Drop')!;
    expect(cand2.sourceItemId).toBe('imp_item_2');
    expect(cand2.alreadyLinkedGroupId).toBeUndefined();
    store.getState().addGrantedSkillGroup({
      label: cand2.skillNameRaw,
      gemId: cand2.gem!.id,
      level: cand2.level,
      source: cand2.sourceTag,
      slot: cand2.slot,
      weaponSets: cand2.weaponSets,
    });
    store.getState().addGemToGroup(
      store.getState().build.skills.find((g) => g.sourceItemId === 'imp_item_2')!.id,
      'poe2_executesupportthree',
    );
    expect(store.getState().build.skills).toHaveLength(3);
    const bothLinkedXml = buildToPobXml(store.getState().build);
    expect(bothLinkedXml).toContain('source="Item:1:Tidebreaker, Pointed Maul"');
    expect(bothLinkedXml).toContain('source="Item:2:Tidebreaker, Pointed Maul"');

    // 2) Paired SkillSet + ItemSet flow: link on Set 1, then switchItemSet(1) + switchSkillSet(1) before XML export.
    const pairedImported = xmlToBuild(twoTidebreakersXml(true));
    store.setState({ build: pairedImported, past: [], future: [] });
    const pCand1 = discoverGrantedSkills(store.getState().build).find((c) => c.skillNameRaw === 'Anchor Drop')!;
    store.getState().addGrantedSkillGroup({
      label: pCand1.skillNameRaw,
      gemId: pCand1.gem!.id,
      level: pCand1.level,
      source: pCand1.sourceTag,
      slot: pCand1.slot,
      weaponSets: pCand1.weaponSets,
    });
    const pGroup1 = store.getState().build.skills.find((g) => g.source === pCand1.sourceTag)!;
    store.getState().addGemToGroup(pGroup1.id, 'poe2_minionpactsupport');
    store.getState().switchItemSet(1);
    store.getState().switchSkillSet(1);
    const pairedExportXml = buildToPobXml(store.getState().build);
    expect(pairedExportXml).toContain('source="Item:1:Tidebreaker, Pointed Maul"');
    expect(pairedExportXml).not.toContain('source="Item:2:Tidebreaker, Pointed Maul"');

    // 3) Legacy slot-only group lacking sourceItemId before switchItemSet(1): switchItemSet pins imp_item_1 first.
    const legacyBase: Build = {
      ...xmlToBuild(twoTidebreakersXml(false)),
    };
    legacyBase.skills = [
      ...legacyBase.skills,
      {
        id: 'legacy_slot_only_anchor',
        label: 'Anchor Drop',
        enabled: true,
        slot: 'Weapon 1',
        source: 'Item:Weapon 1:Tidebreaker',
        weaponSets: [1],
        gems: [
          {
            instanceId: 'leg_1',
            gemId: pCand1.gem!.id,
            skillIdAttr: 'AnchorDropPlayer',
            level: 10,
            quality: 0,
            enabled: true,
            fromItem: true,
          },
          {
            instanceId: 'leg_2',
            gemId: 'poe2_minionpactsupport',
            level: 1,
            quality: 0,
            enabled: true,
          },
        ],
      },
    ];
    store.setState({ build: legacyBase, past: [], future: [] });
    store.getState().switchItemSet(1);
    const legacyExportXml = buildToPobXml(store.getState().build);
    expect(legacyExportXml).toContain('source="Item:1:Tidebreaker, Pointed Maul"');

    // 3b) Legacy dual-linked Crater 16 + Execute III and Crater 18 + Minion Pact I (shared & paired SkillSets,
    //     plus paired equal-level Crater 18 / 18) MUST distinguish both items across switchItemSet(1).
    const legacyDualCraterXml = (mode: 'shared-16-18' | 'paired-16-18' | 'paired-18-18') => {
      const lv1 = mode === 'paired-18-18' ? 18 : 16;
      const g1 = `<Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" source="Item:Weapon 1:Fortified Hammer" label="Crater ${lv1}" slot="Weapon 1" set1="true" set2="false" set3="false">
        <Gem skillId="TriggeredCraterFromEnduranceChargePlayer" fromItem="true" nameSpec="Crater" level="${lv1}" quality="0" enabled="true" />
        <Gem gemId="poe2_executesupportthree" nameSpec="Execute III" level="20" quality="0" enabled="true" />
      </Skill>`;
      const g2 = `<Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" source="Item:Weapon 1:Fortified Hammer" label="Crater 18" slot="Weapon 1" set1="true" set2="false" set3="false">
        <Gem skillId="TriggeredCraterFromEnduranceChargePlayer" fromItem="true" nameSpec="Crater" level="18" quality="0" enabled="true" />
        <Gem gemId="poe2_minionpactsupport" nameSpec="Minion Pact I" level="20" quality="0" enabled="true" />
      </Skill>`;
      const spark = `<Skill enabled="true" mainActiveSkill="1" mainActiveSkillCalcs="1" label="Spark" set1="true" set2="true" set3="true">
        <Gem gemId="poe2_spark" nameSpec="Spark" level="20" quality="0" enabled="true" />
      </Skill>`;
      const skillsXml =
        mode === 'shared-16-18'
          ? `    <SkillSet id="1" title="Shared">${spark}${g1}${g2}</SkillSet>`
          : `    <SkillSet id="1" title="Set 1">${spark}${g1}</SkillSet>
    <SkillSet id="2" title="Set 2">${spark}${g2}</SkillSet>`;
      return `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Warrior" ascendClassName="None" mainSocketGroup="1" activeWeaponSet="1" />
  <Tree activeSpec="1">
    <Spec title="Warrior" treeVersion="1_0" classId="5" classInternalId="5" ascendClassId="0" nodes="44683" />
  </Tree>
  <Skills activeSkillSet="1" defaultGemQuality="0">
${skillsXml}
  </Skills>
  <Items activeItemSet="1" weaponSet="1" useSecondWeaponSet="false">
    <Item id="1">
Rarity: NORMAL
Fortified Hammer
Implicits: 1
Grants Skill: Level ${lv1} Crater
    </Item>
    <Item id="2">
Rarity: NORMAL
Fortified Hammer
Implicits: 1
Grants Skill: Level 18 Crater
    </Item>
    <ItemSet id="1" title="Set 1" weaponSet="1" useSecondWeaponSet="false">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
    <ItemSet id="2" title="Set 2" weaponSet="1" useSecondWeaponSet="false">
      <Slot name="Weapon 1" itemId="2" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1"><ConfigSet id="1" /></Config>
</PathOfBuilding2>`;
    };

    // Shared 16 / 18
    store.setState({ build: xmlToBuild(legacyDualCraterXml('shared-16-18')), past: [], future: [] });
    expect(store.getState().build.skills.slice(1).map((g) => g.sourceItemId)).toEqual([undefined, undefined]);
    store.getState().switchItemSet(1);
    const shared1618Build = store.getState().build;
    expect(shared1618Build.skills.slice(1).map((g) => g.sourceItemId)).toEqual(['imp_item_1', 'imp_item_2']);
    expect(isSkillGroupValidForActiveWeaponSet(shared1618Build, shared1618Build.skills[1]!)).toBe(false);
    expect(isSkillGroupValidForActiveWeaponSet(shared1618Build, shared1618Build.skills[2]!)).toBe(true);
    expect(discoverGrantedSkills(shared1618Build).find((c) => c.skillNameRaw === 'Crater')?.alreadyLinkedGroupId).toBe(
      shared1618Build.skills[2]!.id,
    );
    const legacyShared1618Xml = buildToPobXml(shared1618Build);
    expect([...legacyShared1618Xml.matchAll(/source="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'Item:1:Fortified Hammer',
      'Item:2:Fortified Hammer',
    ]);

    // Paired 16 / 18
    store.setState({ build: xmlToBuild(legacyDualCraterXml('paired-16-18')), past: [], future: [] });
    store.getState().switchItemSet(1);
    store.getState().switchSkillSet(1);
    const paired1618Build = store.getState().build;
    expect(paired1618Build.skillSets![0]!.skills[1]!.sourceItemId).toBe('imp_item_1');
    expect(paired1618Build.skills[1]!.sourceItemId).toBe('imp_item_2');
    expect(isSkillGroupValidForActiveWeaponSet(paired1618Build, paired1618Build.skills[1]!)).toBe(true);
    expect(discoverGrantedSkills(paired1618Build).find((c) => c.skillNameRaw === 'Crater')?.alreadyLinkedGroupId).toBe(
      paired1618Build.skills[1]!.id,
    );
    const legacyPaired1618Xml = buildToPobXml(paired1618Build);
    expect([...legacyPaired1618Xml.matchAll(/source="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'Item:1:Fortified Hammer',
      'Item:2:Fortified Hammer',
    ]);

    // Paired 18 / 18 (item-first, skill-first, return trip in skill-first order, and Spark-only skill-first target)
    store.setState({ build: xmlToBuild(legacyDualCraterXml('paired-18-18')), past: [], future: [] });
    store.getState().switchItemSet(1);
    store.getState().switchSkillSet(1);
    const paired1818Build = store.getState().build;
    expect(isSkillGroupValidForActiveWeaponSet(paired1818Build, paired1818Build.skills[1]!)).toBe(true);
    const legacyPaired1818Xml = buildToPobXml(paired1818Build);
    expect([...legacyPaired1818Xml.matchAll(/source="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'Item:1:Fortified Hammer',
      'Item:2:Fortified Hammer',
    ]);
    // Return trip from 2/2 -> 1/1 in skill-first order must pin Set 2 to imp_item_2 and retain 1, 2.
    store.getState().switchSkillSet(0);
    store.getState().switchItemSet(0);
    const returned1818Build = store.getState().build;
    expect(returned1818Build.skills[1]!.sourceItemId).toBe('imp_item_1');
    expect(returned1818Build.skillSets![1]!.skills[1]!.sourceItemId).toBe('imp_item_2');
    const returned1818Xml = buildToPobXml(returned1818Build);
    expect([...returned1818Xml.matchAll(/source="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'Item:1:Fortified Hammer',
      'Item:2:Fortified Hammer',
    ]);

    // Skill-first switch from initial 1/1 -> 2/2 (`switchSkillSet(1)` then `switchItemSet(1)`)
    store.setState({ build: xmlToBuild(legacyDualCraterXml('paired-18-18')), past: [], future: [] });
    store.getState().switchSkillSet(1);
    store.getState().switchItemSet(1);
    const skillFirst1818Build = store.getState().build;
    expect(skillFirst1818Build.skillSets![0]!.skills[1]!.sourceItemId).toBe('imp_item_1');
    expect(isSkillGroupValidForActiveWeaponSet(skillFirst1818Build, skillFirst1818Build.skills[1]!)).toBe(true);
    expect(discoverGrantedSkills(skillFirst1818Build).find((c) => c.skillNameRaw === 'Crater')?.alreadyLinkedGroupId).toBe(
      skillFirst1818Build.skills[1]!.id,
    );
    const legacySkillFirst1818Xml = buildToPobXml(skillFirst1818Build);
    expect([...legacySkillFirst1818Xml.matchAll(/source="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'Item:1:Fortified Hammer',
      'Item:2:Fortified Hammer',
    ]);

    // Spark-only target in skill-first order (`SkillSet 1` has legacy link, `SkillSet 2` has Spark only)
    const sparkOnlyPairedBuild = xmlToBuild(legacyDualCraterXml('paired-18-18'));
    sparkOnlyPairedBuild.skillSets![1]!.skills = [sparkOnlyPairedBuild.skillSets![1]!.skills[0]!];
    store.setState({ build: sparkOnlyPairedBuild, past: [], future: [] });
    store.getState().switchSkillSet(1);
    store.getState().switchItemSet(1);
    const legacySkillFirstSparkOnlyXml = buildToPobXml(store.getState().build);
    expect([...legacySkillFirstSparkOnlyXml.matchAll(/source="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'Item:1:Fortified Hammer',
    ]);

    // 3c) Shared SkillSet with mixed Desktop numeric (`Item:1:...`) and legacy slot-only (`Item:Weapon 1:...`)
    //     sources on equal-level Crater 18 / 18 (both orders: numeric-first and slot-first).
    const mixedShared1818 = xmlToBuild(
      legacyDualCraterXml('shared-16-18')
        .replace(/Level 16 Crater/g, 'Level 18 Crater')
        .replace('level="16"', 'level="18"')
        .replace('source="Item:Weapon 1:Fortified Hammer" label="Crater 16"', 'source="Item:1:Fortified Hammer" label="Crater 18 A"'),
    );
    expect(mixedShared1818.skills.slice(1).map((g) => g.sourceItemId)).toEqual(['imp_item_1', undefined]);
    store.setState({ build: mixedShared1818, past: [], future: [] });
    store.getState().switchItemSet(1);
    const mixedAfterSwitch = store.getState().build;
    expect(mixedAfterSwitch.skills.slice(1).map((g) => g.sourceItemId)).toEqual(['imp_item_1', 'imp_item_2']);
    expect(isSkillGroupValidForActiveWeaponSet(mixedAfterSwitch, mixedAfterSwitch.skills[1]!)).toBe(false);
    expect(isSkillGroupValidForActiveWeaponSet(mixedAfterSwitch, mixedAfterSwitch.skills[2]!)).toBe(true);
    const mixedSharedXml = buildToPobXml(mixedAfterSwitch);
    expect([...mixedSharedXml.matchAll(/source="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'Item:1:Fortified Hammer',
      'Item:2:Fortified Hammer',
    ]);

    // Reversed group order (slot-only first, numeric second) must also reserve imp_item_1 and assign imp_item_2 to slot-only.
    const mixedReversed = xmlToBuild(
      legacyDualCraterXml('shared-16-18')
        .replace(/Level 16 Crater/g, 'Level 18 Crater')
        .replace('level="16"', 'level="18"')
        .replace('source="Item:Weapon 1:Fortified Hammer" label="Crater 18"', 'source="Item:1:Fortified Hammer" label="Crater 18"'),
    );
    expect(mixedReversed.skills.slice(1).map((g) => g.sourceItemId)).toEqual([undefined, 'imp_item_1']);
    store.setState({ build: mixedReversed, past: [], future: [] });
    store.getState().switchItemSet(1);
    expect(store.getState().build.skills.slice(1).map((g) => g.sourceItemId)).toEqual(['imp_item_2', 'imp_item_1']);

    // 4) Live Desktop PoB2 HeadlessWrapper verification across 2 -> 1 -> 2 -> 1 visits.
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
    const cacheDir = path.join(repoRoot, '.cache');
    const luajitBin = process.env.LUAJIT_BIN || path.join(cacheDir, 'luajit-src/src/luajit');
    const upstreamRepo = path.join(cacheDir, 'upstream-pob2');
    const upstreamSrc = path.join(upstreamRepo, 'src');
    if (process.env.WEBPOB_LIVE_LUAJIT !== '1' || !existsSync(luajitBin) || !existsSync(path.join(upstreamSrc, 'HeadlessWrapper.lua'))) {
      return;
    }

    const luaScript = [
      'function loadfile(p)',
      '  local f, err = io.open(p, "r")',
      '  if not f then return nil, err end',
      '  local s = f:read("*a"); f:close()',
      '  s = s:gsub("^#@[^\\r\\n]*", "--")',
      '  return loadstring(s, "@" .. p)',
      'end',
      'function dofile(p)',
      '  local fn, err = loadfile(p)',
      '  if not fn then error(err) end',
      '  return fn()',
      'end',
      'print = function() end',
      'dofile("HeadlessWrapper.lua")',
      'local function dumpGroups(tag)',
      '  io.write("PHASE " .. tag .. "\\n")',
      '  for _, g in ipairs(build.skillsTab.socketGroupList) do',
      '    if g.source and g.source:match("^Item:") then',
      '      local a, sup = g.gemList[1], g.gemList[2]',
      '      io.write((g.slot or "") .. " | " .. (a and a.nameSpec or "") .. " | " .. tostring(a and a.level or "") .. " | " .. tostring(#g.gemList) .. " | " .. (sup and sup.nameSpec or "-") .. "\\n")',
      '    end',
      '  end',
      '  io.write("ENDPHASE\\n")',
      'end',
      'local input = io.read("*a")',
      'local pos = 1',
      'while true do',
      '  local s, e, mode, tag = input:find("<<<CASE:(%a+):([^>]+)>>>\\n", pos)',
      '  if not s then break end',
      '  local es, ee = input:find("\\n<<<END>>>", e + 1, true)',
      '  local xml = input:sub(e + 1, es - 1)',
      '  pos = ee + 1',
      '  loadBuildFromXML(xml, tag)',
      '  runCallback("OnFrame")',
      '  assert(not (__mainObject__ and __mainObject__.promptMsg), tostring(__mainObject__ and __mainObject__.promptMsg))',
      '  dumpGroups(tag .. ":set2_v1")',
      '  build.itemsTab:SetActiveItemSet(1)',
      '  if mode == "paired" then build.skillsTab:SetActiveSkillSet(1) end',
      '  runCallback("OnFrame")',
      '  dumpGroups(tag .. ":set1_v1")',
      '  build.itemsTab:SetActiveItemSet(2)',
      '  if mode == "paired" then build.skillsTab:SetActiveSkillSet(2) end',
      '  runCallback("OnFrame")',
      '  dumpGroups(tag .. ":set2_v2")',
      '  build.itemsTab:SetActiveItemSet(1)',
      '  if mode == "paired" then build.skillsTab:SetActiveSkillSet(1) end',
      '  runCallback("OnFrame")',
      '  dumpGroups(tag .. ":set1_v2")',
      'end',
    ].join('\n');

    const luaCases = [
      { mode: 'single', id: 'single-switch', xml: singleExportXml, set2: ['Weapon 1 | Anchor Drop | 6 | 1 | -'], set1: ['Weapon 1 | Anchor Drop | 5 | 2 | Minion Pact I'] },
      { mode: 'single', id: 'both-linked', xml: bothLinkedXml, set2: ['Weapon 1 | Anchor Drop | 6 | 2 | Execute III'], set1: ['Weapon 1 | Anchor Drop | 5 | 2 | Minion Pact I'] },
      { mode: 'paired', id: 'paired-switch', xml: pairedExportXml, set2: ['Weapon 1 | Anchor Drop | 6 | 1 | -'], set1: ['Weapon 1 | Anchor Drop | 5 | 2 | Minion Pact I'] },
      { mode: 'single', id: 'legacy-pinned', xml: legacyExportXml, set2: ['Weapon 1 | Anchor Drop | 6 | 1 | -'], set1: ['Weapon 1 | Anchor Drop | 5 | 2 | Minion Pact I'] },
      { mode: 'single', id: 'legacy-shared-16-18', xml: legacyShared1618Xml, set2: ['Weapon 1 | Crater | 18 | 2 | Minion Pact I'], set1: ['Weapon 1 | Crater | 16 | 2 | Execute III'] },
      { mode: 'paired', id: 'legacy-paired-16-18', xml: legacyPaired1618Xml, set2: ['Weapon 1 | Crater | 18 | 2 | Minion Pact I'], set1: ['Weapon 1 | Crater | 16 | 2 | Execute III'] },
      { mode: 'paired', id: 'legacy-paired-18-18', xml: legacyPaired1818Xml, set2: ['Weapon 1 | Crater | 18 | 2 | Minion Pact I'], set1: ['Weapon 1 | Crater | 18 | 2 | Execute III'] },
      { mode: 'paired', id: 'legacy-skill-first-18-18', xml: legacySkillFirst1818Xml, set2: ['Weapon 1 | Crater | 18 | 2 | Minion Pact I'], set1: ['Weapon 1 | Crater | 18 | 2 | Execute III'] },
      { mode: 'paired', id: 'legacy-skill-first-spark-only', xml: legacySkillFirstSparkOnlyXml, set2: ['Weapon 1 | Crater | 18 | 1 | -'], set1: ['Weapon 1 | Crater | 18 | 2 | Execute III'] },
      { mode: 'single', id: 'legacy-mixed-shared-18-18', xml: mixedSharedXml, set2: ['Weapon 1 | Crater | 18 | 2 | Minion Pact I'], set1: ['Weapon 1 | Crater | 18 | 2 | Execute III'] },
    ] as const;

    const stdinText = luaCases.map((c) => `<<<CASE:${c.mode}:${c.id}>>>\n${c.xml}\n<<<END>>>`).join('\n');
    const stdout = execFileSync(luajitBin, ['-e', luaScript], {
      input: stdinText,
      cwd: upstreamSrc,
      env: {
        ...process.env,
        LUA_PATH: `${path.join(upstreamRepo, 'runtime/lua/?.lua')};${path.join(upstreamRepo, 'runtime/lua/?/init.lua')};${upstreamSrc}/?.lua;;`,
        LUA_CPATH: `${path.join(cacheDir, 'clibs/?.so')};;`,
      },
      timeout: 35_000,
      encoding: 'utf8',
    });

    const readPhase = (tag: string): string[] => {
      const marker = `PHASE ${tag}\n`;
      const start = stdout.indexOf(marker);
      expect(start).toBeGreaterThanOrEqual(0);
      const bodyStart = start + marker.length;
      const end = stdout.indexOf('\nENDPHASE\n', bodyStart);
      expect(end).toBeGreaterThanOrEqual(bodyStart);
      return stdout.slice(bodyStart, end).split('\n').filter(Boolean);
    };

    for (const c of luaCases) {
      expect(readPhase(`${c.id}:set2_v1`)).toEqual([...c.set2]);
      expect(readPhase(`${c.id}:set1_v1`)).toEqual([...c.set1]);
      expect(readPhase(`${c.id}:set2_v2`)).toEqual([...c.set2]);
      expect(readPhase(`${c.id}:set1_v2`)).toEqual([...c.set1]);
    }
  });
});

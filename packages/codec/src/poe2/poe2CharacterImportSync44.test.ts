import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as data from '@webpob/data';
import type { Build } from '@webpob/core';
import {
  parseCharacterJsonToBuildWithDiagnostics, reconcileCharacterImportSkills, type GggRawItem,
} from '../characterImporter.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';

beforeAll(() => {
  const read = (name: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${name}.json`, import.meta.url), 'utf8',
  ));
  data.registerBaseItems(read('bases'));
  data.registerGemsData('poe2', read('gems'));
  data.registerClassesData('poe2', read('classes'));
  data.registerTreeData(data.hydrateCompactTree(read('tree-1_0')));
  data.setLatestTreeVersion('poe2', '1_0');
});

const profile = (skills: GggRawItem[], equipment: GggRawItem[], jewels: GggRawItem[] = [], hashes: number[] = []) =>
  parseCharacterJsonToBuildWithDiagnostics({ game: 'poe2', itemsJson: {
    character: { class: 'Warrior', level: 90, skills, equipment, jewels, passives: { hashes } },
  } });
const hammer = (name: string, inventoryId = 'Weapon2', level = 18): GggRawItem => ({
  baseType: 'Fortified Hammer', inventoryId, id: inventoryId,
  grantedSkills: [{ name: 'Grants Skill', values: [[`Level ${level} ${name}`]] }],
});
const active = (typeLine: string): GggRawItem => ({
  baseType: 'Uncut Skill Gem', typeLine,
  socketedItems: ['Execute III', 'Cooldown Recovery II'].map(baseType => ({ baseType, support: true })),
});
const leap = (name: string): GggRawItem => ({
  typeLine: 'Leap Slam', socketedItems: [{ typeLine: name, support: true }],
});
const roundTrip = (build: Build) => xmlToBuild(buildToPobXml(build));

describe('item effects sharing a support name (#3039)', () => {
  const collisions = [
    ['Crater', 'TriggeredCraterFromEnduranceChargePlayer', 'poe2_cratersupport', 'SupportCraterPlayer'],
    ['Bone Shrapnel', 'TriggeredBoneShrapnelOnPinPlayer', 'poe2_boneshrapnelsupport', 'SupportBoneShrapnelPlayer'],
    ['Accelerated Growth', 'TriggeredAcceleratedGrowthOnDrenchPlayer', 'poe2_explosivegrowthsupport', 'SupportExplosiveGrowthPlayer'],
    ['Elemental Discharge', 'TriggeredElementalDischargeOnConsumeIgnitePlayer', 'poe2_elementaldischarge', 'SupportElementalDischargePlayer'],
  ] as const;

  it.each(collisions)('keeps the swap grant distinct from linked %s through XML and reimport', (name, skillId, support, supportId) => {
    const itemName = name === 'Bone Shrapnel' ? 'Bone Shrapnel Explosion' : name;
    const gear = [hammer(itemName)];
    const { build, skippedGems } = profile([active(name), leap(name)], gear);
    expect(skippedGems).toEqual([]);
    const xml = buildToPobXml(build);
    expect(xml).toContain('source="Item:1:Fortified Hammer"');
    expect(xml).toContain(`<Gem skillId="${skillId}" fromItem="true" nameSpec="${itemName}" level="18"`);
    const restored = xmlToBuild(xml);
    restored.skills[0]!.gems[1]!.enabled = false;
    const incoming = profile([leap(name), { skillId, typeLine: name }], gear).build;
    const merged = reconcileCharacterImportSkills(incoming, restored);
    expect(merged.skills[1]!.gems[1]!.enabled).toBe(false);
    for (const current of [build, restored, merged]) {
      expect(current.skills).toHaveLength(2);
      const grant = current.skills.find(g => g.slot === 'Weapon 1 Swap')!;
      expect(grant).toMatchObject({
        weaponSets: [2], source: 'Item:Weapon 1 Swap:Fortified Hammer',
        gems: [
          { skillIdAttr: skillId, nameSpec: itemName, fromItem: true, level: 18 },
          { gemId: 'poe2_executesupportthree' }, { gemId: 'poe2_cooldownrecoverysupporttwo' },
        ],
      });
      expect(grant.gems[0]!.gemId).not.toBe(support);
      expect(current.items[current.equipped['Weapon 1 Swap']!]!.grantedSkills)
        .toMatchObject([{ skillId, level: 18, name: itemName }]);
      const linked = current.skills.find(g => g.id === current.mainSkillGroupId)!;
      expect(linked.gems).toMatchObject([{ gemId: 'poe2_leapslam' }, { gemId: support, skillIdAttr: supportId }]);
      expect(linked.gems[1]!.fromItem).toBeUndefined();
    }
  });

  it.each(collisions)('drops orphaned %s links without losing the independent support', (name, _, support) => {
    const { build, skippedGems } = profile([active(name), leap(name)], []);
    expect(build.skills).toMatchObject([{ gems: [{ gemId: 'poe2_leapslam' }, { gemId: support }] }]);
    expect(skippedGems).toEqual([{ name, kind: 'active', skippedSupportCount: 2, itemGrantIssue: 'missing' }]);
  });

  it.each(collisions)('links the first %s source once and retains the bare swap skill (#3074)', (name, skillId) => {
    const gear = [hammer(name, 'Weapon', 16), hammer(name)];
    const { build, skippedGems } = profile([active(name)], gear);
    expect(skippedGems).toEqual([]);
    for (const current of [build, roundTrip(build), reconcileCharacterImportSkills(profile([active(name)], gear.reverse()).build, build)]) {
      expect(current.skills).toHaveLength(2);
      for (const [index, slot] of ['Weapon 1', 'Weapon 1 Swap'].entries()) {
        expect(current.skills.find(g => g.slot === slot)).toMatchObject({
          weaponSets: [index + 1], gems: [
            { skillIdAttr: skillId, fromItem: true, level: index ? 18 : 16 },
            ...(index ? [] : [{ gemId: 'poe2_executesupportthree' }, { gemId: 'poe2_cooldownrecoverysupporttwo' }]),
          ],
        });
      }
    }
  });

  it.each(['Level', '等级', '等級'])('matches unassigned Crater by %s and consumes each hammer once', name => {
    const gear = [hammer('Crater', 'Weapon', 16), hammer('Crater')];
    const linked: GggRawItem = { ...active('Crater'), properties: [{ name, values: [['18']] }] };
    for (const skills of [[linked], [linked, { typeLine: 'Crater' }, linked]]) {
      const { build, skippedGems } = profile(skills, gear);
      expect(skippedGems).toEqual([]);
      build.activeWeaponSet = 2;
      for (const current of [build, roundTrip(build)]) {
        expect(current.activeWeaponSet).toBe(2);
        expect(current.skills).toHaveLength(2);
        expect(current.skills.find(g => g.slot === 'Weapon 1 Swap')).toMatchObject({
          weaponSets: [2], gems: [{ level: 18, skillIdAttr: 'TriggeredCraterFromEnduranceChargePlayer' },
            { gemId: 'poe2_executesupportthree' }, { gemId: 'poe2_cooldownrecoverysupporttwo' }],
        });
        expect(current.skills.find(g => g.slot === 'Weapon 1')).toMatchObject({
          weaponSets: [1], gems: [{ level: 16, skillIdAttr: 'TriggeredCraterFromEnduranceChargePlayer' }],
        });
      }
    }
  });

  const crater = (level?: number, inventoryId?: string, linked = false): GggRawItem => ({
    typeLine: 'Crater', inventoryId,
    properties: level ? [{ name: 'Level', values: [[String(level)]] }] : [],
    socketedItems: linked ? [{ baseType: 'Execute III', support: true }] : [],
  });
  const main = hammer('Crater', 'Weapon', 16);
  const swap = hammer('Crater');
  const equalMain = hammer('Crater', 'Weapon');
  const offhand = hammer('Crater', 'Offhand');
  const linkedMain = crater(16, 'Weapon', true);
  const expectedMain = [['Weapon 1', 16, 2], ['Weapon 1 Swap', 18, 1]];
  const expectedHands = [['Weapon 1', 18, 2], ['Weapon 2', 18, 1]];
  it.each([
    ['bare before slotted', [main, swap], [crater(), linkedMain], expectedMain],
    ['slotted before bare', [main, swap], [linkedMain, crater()], expectedMain],
    ['bare before leveled', [swap, main], [crater(), crater(16, undefined, true)], expectedMain],
    ['leveled before bare', [main, swap], [crater(16, undefined, true), crater()], expectedMain],
    ['explicit swap', [equalMain, swap], [crater(18, 'Weapon2', true)], [['Weapon 1', 18, 1], ['Weapon 1 Swap', 18, 2]]],
    ['offhand first', [offhand, equalMain], [crater(18, 'Weapon', true)], expectedHands],
    ['main hand first', [equalMain, offhand], [crater(18, 'Weapon', true)], expectedHands],
    ['unassigned links', [offhand, equalMain], [crater(), crater(undefined, undefined, true)], expectedHands],
    ['slot before level', [main, swap], [crater(16), crater(18, 'Weapon', true)], expectedMain],
    ['unmatched level', [main, swap], [crater(16), crater(17, undefined, true)], [['Weapon 1', 16, 1], ['Weapon 1 Swap', 18, 2]]],
  ] as const)('reserves Crater grants across the entire list and preserves levels through XML (%s)', (_, gear, requests, expected) => {
    const { build, skippedGems } = profile([...requests], [...gear]);
    expect(skippedGems).toEqual([]);
    for (const set of [1, 2] as const) {
      build.activeWeaponSet = set;
      for (const current of [build, roundTrip(build)]) {
        expect(current.activeWeaponSet).toBe(set);
        expect(current.skills.map(g => [g.slot, g.gems[0]!.level, g.gems.length])).toEqual(expected);
        for (const group of current.skills) {
          expect(group.weaponSets).toEqual([group.slot!.endsWith(' Swap') ? 2 : 1]);
          expect(group.gems[0]!.level).toBe(current.items[current.equipped[group.slot!]!]!.grantedSkills![0]!.level);
          if (group.gems.length > 1) expect(group.gems[1]!.gemId).toBe('poe2_executesupportthree');
        }
      }
    }
  });

  it('orders all three sets by hand before other slots and respects explicit offhand links', () => {
    const gear = ['Ring2', 'Offhand3', 'Weapon2', 'Offhand', 'Ring', 'Weapon3', 'Offhand2', 'Weapon']
      .map(slot => hammer('Crater', slot));
    const { build } = profile([crater(18, 'Offhand2', true), crater(18, 'Offhand3', true)], gear);
    expect(build.skills.map(g => [g.slot, g.gems.length])).toEqual([
      ['Weapon 1', 1], ['Weapon 2', 1], ['Weapon 1 Swap', 1], ['Weapon 2 Swap', 2],
      ['Weapon 1 Set 3', 1], ['Weapon 2 Set 3', 2], ['Ring 1', 1], ['Ring 2', 1],
    ]);
  });

  it('prefers the matching level among multiple grants on one hand without duplicating its implicit', () => {
    const gear = [{
      ...main, implicitMods: ['Grants Skill: Level 16 Crater'],
      grantedSkills: [{ name: 'Crater', level: 16 }, { name: 'Crater', level: 18 }],
    }];
    const { build } = profile([crater(undefined, 'Weapon'), crater(18, 'Weapon', true)], gear);
    for (const current of [build, roundTrip(build)]) {
      expect(current.skills.map(g => [g.slot, g.gems[0]!.level, g.gems.length])).toEqual([
        ['Weapon 1', 16, 1], ['Weapon 1', 18, 2],
      ]);
      expect(current.items[current.equipped['Weapon 1']!]!.grantedSkills?.map(g => g.level)).toEqual([16, 18]);
    }
  });

  it('does not attach supports across different effect IDs sharing the same grant line, including through XML', () => {
    const ids = ['TriggeredCraterFromEnduranceChargePlayer', 'OtherCraterPlayer'];
    const gear = ids.map((skillId, index) => ({
      ...hammer('Crater', index ? 'Weapon2' : 'Weapon'),
      implicitMods: ['Grants Skill: Level 18 Crater'],
      grantedSkills: [{ name: 'Crater', level: 18, skillId }],
    }));
    const { build, skippedGems } = profile([crater(undefined, undefined, true)], gear);
    expect(skippedGems).toMatchObject([{ name: 'Crater', skippedSupportCount: 1, itemGrantIssue: 'ambiguous' }]);
    const xml = buildToPobXml(build);
    // A source-only Skill must also recover its effect from the granting Item.
    const rediscovered = xmlToBuild(xml.replace(/<Gem [^>]*\/>/g, ''));
    for (const current of [build, xmlToBuild(xml), rediscovered, roundTrip(rediscovered)]) {
      expect(current.skills).toHaveLength(2);
      for (const [index, slot] of (['Weapon 1', 'Weapon 1 Swap'] as const).entries()) {
        const id = ids[index]!;
        const group = current.skills[index]!;
        expect(group.slot).toBe(slot);
        expect(group.gems).toMatchObject([{ gemId: id, skillIdAttr: id, nameSpec: 'Crater', fromItem: true, level: 18 }]);
        expect(data.getGemById('poe2', group.gems[0]!.gemId)?.category).not.toBe('support');
        expect(current.items[current.equipped[slot]!]!.grantedSkills).toEqual([{ name: 'Crater', level: 18, skillId: id }]);
      }
    }
  });

  it('keeps unknown active IDs separate from a same-name linked support without custom XML metadata', () => {
    const { build } = profile([crater()], [main]);
    const xml = buildToPobXml(build).replace('TriggeredCraterFromEnduranceChargePlayer', 'OtherCraterPlayer')
      .replace('</Skill>', '<Gem nameSpec="Crater" skillId="SupportCraterPlayer" /></Skill>');
    const standalone = xml.replace(/ source="[^"]+"| fromItem="true"/g, '');
    for (const input of [xml, xml.replace(' fromItem="true"', ''), standalone, standalone.replace('<Gem ', '<Gem gemId="Unknown" ')]) {
      expect(xmlToBuild(input).skills[0]!.gems).toMatchObject([
        { gemId: 'OtherCraterPlayer', skillIdAttr: 'OtherCraterPlayer' },
        { gemId: 'poe2_cratersupport', skillIdAttr: 'SupportCraterPlayer' },
      ]);
    }
  });

  it('accepts a grant with only an effect ID and uses explicit identities for name collisions', () => {
    const skillId = 'TriggeredCraterFromEnduranceChargePlayer';
    const gear = [{ ...hammer('Crater'), grantedSkills: [{ skillId, level: 18 }] }];
    const { build } = profile([
      { ...active('Crater'), skillId },
      { typeLine: 'Leap Slam', socketedItems: [{ gemId: 'poe2_cratersupport', typeLine: 'Crater' }] },
    ], gear);
    const xml = buildToPobXml(build);
    const restored = xmlToBuild(xml.replace(` skillId="${skillId}"`, ''));
    expect(restored.skills[0]!.gems[0]).toMatchObject({ skillIdAttr: skillId, level: 18 });
    expect(restored.skills[1]!.gems[1]).toMatchObject({ gemId: 'poe2_cratersupport', skillIdAttr: 'SupportCraterPlayer' });
  });

  it('accepts localized mod grants and explicit support IDs', () => {
    const { build } = profile([{ typeLine: '陨坑' }, {
      typeLine: 'Leap Slam', socketedItems: [{ skillId: 'SupportCraterPlayer' }],
    }], [{ baseType: 'Fortified Hammer', inventoryId: 'Weapon2', explicitMods: ['获得技能：等级 18 陨坑'] }]);
    expect(build.skills[0]!.gems[0]).toMatchObject({ skillIdAttr: 'TriggeredCraterFromEnduranceChargePlayer', level: 18 });
    expect(build.skills[1]!.gems[1]).toMatchObject({ gemId: 'poe2_cratersupport' });
  });

  it.each([
    ['钙质碎片爆破', '钙质碎片', 'Level 18 Bone Shrapnel Explosion'],
    ['骨片爆炸', '骨片', 'Level 18 Bone Shrapnel Explosion'],
    ['钙质碎片爆破', '钙质碎片', '等级 18 钙质碎片爆破'],
    ['骨片爆炸', '骨片', '等級 18 骨片爆炸'],
  ] as const)('preserves Chinese active %s and both supports through XML and reimport (%s)', (activeZh, supportZh, grantLine) => {
    const gear: GggRawItem[] = [{
      baseType: 'Fortified Hammer',
      inventoryId: 'Weapon2',
      id: 'Weapon2',
      grantedSkills: [{ name: 'Grants Skill', values: [[grantLine]] }],
    }];
    const { build, skippedGems } = profile([
      active(activeZh),
      { typeLine: 'Leap Slam', socketedItems: [{ typeLine: supportZh, support: true }] },
    ], gear);
    expect(skippedGems).toEqual([]);
    const restored = roundTrip(build);
    const merged = reconcileCharacterImportSkills(
      profile([active(activeZh), { typeLine: 'Leap Slam', socketedItems: [{ typeLine: supportZh, support: true }] }], gear).build,
      restored,
    );
    for (const current of [build, restored, merged]) {
      expect(current.skills).toHaveLength(2);
      const grant = current.skills.find(g => g.slot === 'Weapon 1 Swap')!;
      expect(grant.gems).toMatchObject([
        {
          gemId: 'TriggeredBoneShrapnelOnPinPlayer',
          skillIdAttr: 'TriggeredBoneShrapnelOnPinPlayer',
          nameSpec: 'Bone Shrapnel Explosion',
          fromItem: true,
          level: 18,
        },
        { gemId: 'poe2_executesupportthree' },
        { gemId: 'poe2_cooldownrecoverysupporttwo' },
      ]);
      const linked = current.skills.find(g => g.id === current.mainSkillGroupId)!;
      expect(linked.gems).toMatchObject([
        { gemId: 'poe2_leapslam' },
        { gemId: 'poe2_boneshrapnelsupport', skillIdAttr: 'SupportBoneShrapnelPlayer' },
      ]);
    }
  });
  it('exports Desktop PoB2 Item:<id>:<fullName> sources and preserves linked supports in HeadlessWrapper across equipment orders and weapon sets (#3074)', () => {
    const tidebreaker = (inventoryId: string): GggRawItem => ({
      baseType: 'Pointed Maul',
      typeLine: 'Pointed Maul',
      name: 'Tidebreaker',
      frameType: 3,
      inventoryId,
      id: inventoryId,
      implicitMods: ['Grants Skill: Level 10 Anchor Drop'],
    });
    const anchorWithMinionPact = (inventoryId?: string): GggRawItem => ({
      typeLine: 'Anchor Drop',
      inventoryId,
      socketedItems: [{ baseType: 'Minion Pact I', support: true }],
    });

    const cases = [
      {
        id: 'crater-main-first',
        build: profile([crater(), linkedMain], [main, swap]).build,
        expectedXmlSources: [
          ['Weapon 1', 'Item:1:Fortified Hammer'],
          ['Weapon 1 Swap', 'Item:2:Fortified Hammer'],
        ],
        expectedDesktopGroups: [
          'Weapon 1 | Crater | 16 | 2 | Execute III',
          'Weapon 1 Swap | Crater | 18 | 1 | -',
        ],
      },
      {
        id: 'crater-swap-first',
        build: profile([crater(18, 'Weapon2', true)], [swap, equalMain]).build,
        expectedXmlSources: [
          ['Weapon 1', 'Item:2:Fortified Hammer'],
          ['Weapon 1 Swap', 'Item:1:Fortified Hammer'],
        ],
        expectedDesktopGroups: [
          'Weapon 1 | Crater | 18 | 1 | -',
          'Weapon 1 Swap | Crater | 18 | 2 | Execute III',
        ],
      },
      {
        id: 'tidebreaker-main-first',
        build: profile([anchorWithMinionPact('Weapon')], [tidebreaker('Weapon'), tidebreaker('Weapon2')]).build,
        expectedXmlSources: [['Weapon 1', 'Item:1:Tidebreaker, Pointed Maul']],
        expectedDesktopGroups: [
          'Weapon 1 | Anchor Drop | 3 | 2 | Minion Pact I',
          'Weapon 1 Swap | Anchor Drop | 3 | 1 | -',
        ],
      },
      {
        id: 'tidebreaker-swap-first',
        build: profile([anchorWithMinionPact('Weapon2')], [tidebreaker('Weapon2'), tidebreaker('Weapon')]).build,
        expectedXmlSources: [['Weapon 1 Swap', 'Item:1:Tidebreaker, Pointed Maul']],
        expectedDesktopGroups: [
          'Weapon 1 Swap | Anchor Drop | 3 | 2 | Minion Pact I',
          'Weapon 1 | Anchor Drop | 3 | 1 | -',
        ],
      },
    ] as const;

    const payloads: Array<{ id: string; set: 1 | 2; xml: string; expected: readonly string[] }> = [];
    for (const c of cases) {
      for (const set of [1, 2] as const) {
        const candidate: Build = { ...c.build, activeWeaponSet: set };
        for (const xml of [buildToPobXml(candidate), buildToPobXml(xmlToBuild(buildToPobXml(candidate)))]) {
          for (const [slot, expectedSource] of c.expectedXmlSources) {
            expect(xml).toContain(`source="${expectedSource}"`);
            expect(xml).toContain(`slot="${slot}"`);
          }
        }
        payloads.push({
          id: c.id,
          set,
          xml: buildToPobXml(candidate),
          expected: c.expectedDesktopGroups,
        });
      }
    }

    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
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
      'local origPrint = print',
      'print = function() end',
      'dofile("HeadlessWrapper.lua")',
      'local input = io.read("*a")',
      'for block in input:gmatch("<<<CASE:([^>]+)>>>\\n(.-)\\n<<<END>>>") do end',
      'local pos = 1',
      'while true do',
      '  local s, e, tag = input:find("<<<CASE:([^>]+)>>>\\n", pos)',
      '  if not s then break end',
      '  local es, ee = input:find("\\n<<<END>>>", e + 1, true)',
      '  if not es then error("Unterminated XML block for " .. tostring(tag)) end',
      '  local xml = input:sub(e + 1, es - 1)',
      '  pos = ee + 1',
      '  loadBuildFromXML(xml, tag)',
      '  runCallback("OnFrame")',
      '  assert(not (__mainObject__ and __mainObject__.promptMsg), tostring(__mainObject__ and __mainObject__.promptMsg))',
      '  io.write("CASE " .. tag .. "\\n")',
      '  for _, g in ipairs(build.skillsTab.socketGroupList) do',
      '    if g.source and g.source:match("^Item:") then',
      '      local a, sup = g.gemList[1], g.gemList[2]',
      '      io.write((g.slot or "") .. " | " .. (a and a.nameSpec or "") .. " | " .. tostring(a and a.level or "") .. " | " .. tostring(#g.gemList) .. " | " .. (sup and sup.nameSpec or "-") .. "\\n")',
      '    end',
      '  end',
      '  io.write("ENDCASE\\n")',
      'end',
    ].join('\n');

    const stdinText = payloads
      .map((p) => `<<<CASE:${p.id}@set${p.set}>>>\n${p.xml}\n<<<END>>>`)
      .join('\n');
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

    for (const p of payloads) {
      const marker = `CASE ${p.id}@set${p.set}\n`;
      const start = stdout.indexOf(marker);
      expect(start).toBeGreaterThanOrEqual(0);
      const bodyStart = start + marker.length;
      const end = stdout.indexOf('\nENDCASE\n', bodyStart);
      expect(end).toBeGreaterThanOrEqual(bodyStart);
      const rows = stdout.slice(bodyStart, end).split('\n').filter(Boolean);
      expect(rows).toEqual([...p.expected]);
    }
  });

  it('preserves granting item identity across ItemSet and SkillSet switches and disambiguates slot-only loadouts in Desktop PoB2 (#3074)', () => {
    const tidebreaker = (inventoryId: string): GggRawItem => ({
      baseType: 'Pointed Maul',
      typeLine: 'Pointed Maul',
      name: 'Tidebreaker',
      frameType: 3,
      inventoryId,
      id: inventoryId,
      implicitMods: ['Grants Skill: Level 10 Anchor Drop'],
    });
    const anchorWithMinionPact: GggRawItem = {
      typeLine: 'Anchor Drop',
      inventoryId: 'Weapon',
      socketedItems: [{ baseType: 'Minion Pact I', support: true }],
    };

    const a16 = profile([crater(16, 'Weapon', true)], [hammer('Crater', 'Weapon', 16)]).build;
    const z18 = profile([crater(18, 'Weapon')], [hammer('Crater', 'Weapon', 18)]).build;
    const z18Equal = profile([crater(18, 'Weapon', true)], [hammer('Crater', 'Weapon', 18)]).build;
    const tb = profile([anchorWithMinionPact], [tidebreaker('Weapon')]).build;

    const item16 = { ...Object.values(a16.items)[0]!, id: 'imp_item_43' };
    const item18 = { ...Object.values(z18.items)[0]!, id: 'imp_item_17' };
    const item18a = { ...Object.values(z18Equal.items)[0]!, id: 'imp_item_43' };
    const item18b = { ...Object.values(z18.items)[0]!, id: 'imp_item_17' };
    const itemTb = { ...Object.values(tb.items)[0]!, id: 'imp_item_17' };

    const switchToItemSet2 = (b: Build): Build => ({
      ...b,
      activeItemSetIndex: 1,
      equipped: { ...b.itemSets![1]!.equipped },
    });

    // 1) Lv.16 hammer (linked Execute III) in Set 1 vs Lv.18 hammer in Set 2:
    //    test numeric import -> xmlToBuild -> switchItemSet(1) -> export, AND slot-only without sourceItemId.
    const twoHammersInitial: Build = {
      ...a16,
      items: { [item16.id]: item16, [item18.id]: item18 },
      skills: [{ ...a16.skills[0]!, source: 'Item:43:Fortified Hammer', sourceItemId: undefined }],
      equipped: { 'Weapon 1': item16.id },
      activeItemSetIndex: 0,
      itemSets: [item16, item18].map((it, i) => ({
        id: String(i + 1),
        title: `Set ${i + 1}`,
        weaponSet: 1 as const,
        equipped: { 'Weapon 1': it.id },
      })),
    };
    const twoHammersImported = xmlToBuild(buildToPobXml(twoHammersInitial));
    expect(twoHammersImported.skills[0]!.source).toBe('Item:Weapon 1:Fortified Hammer');
    expect(twoHammersImported.skills[0]!.sourceItemId).toBe('imp_item_1');
    const slotOnlyTwoHammers: Build = {
      ...twoHammersImported,
      skills: twoHammersImported.skills.map((g) => ({ ...g, sourceItemId: undefined })),
    };

    // 2) Equal-level Lv.18 hammers in Set 1 (linked) and Set 2 (unlinked): sourceItemId keeps Item:1 across switchItemSet(1).
    const equalHammersImported = xmlToBuild(
      buildToPobXml({
        ...z18Equal,
        items: { [item18a.id]: item18a, [item18b.id]: item18b },
        skills: [{ ...z18Equal.skills[0]!, source: 'Item:43:Fortified Hammer', sourceItemId: undefined }],
        equipped: { 'Weapon 1': item18a.id },
        activeItemSetIndex: 0,
        itemSets: [item18a, item18b].map((it, i) => ({
          id: String(i + 1),
          title: `Set ${i + 1}`,
          weaponSet: 1 as const,
          equipped: { 'Weapon 1': it.id },
        })),
      }),
    );

    // 3) Two SkillSets + two ItemSets (Crater+Execute III on Hammer in Set 1, Anchor Drop+Minion Pact I on Tidebreaker in Set 2),
    //    switching BOTH activeItemSetIndex=1 and activeSkillSetIndex=1 before export.
    const dualLoadoutImported = xmlToBuild(
      buildToPobXml({
        ...a16,
        items: { [item16.id]: item16, [itemTb.id]: itemTb },
        skills: [{ ...a16.skills[0]!, source: 'Item:43:Fortified Hammer', sourceItemId: undefined }],
        skillSets: [
          {
            id: '1',
            title: 'Crater Set',
            skills: [{ ...a16.skills[0]!, source: 'Item:43:Fortified Hammer', sourceItemId: undefined }],
            mainSkillGroupId: a16.mainSkillGroupId,
          },
          {
            id: '2',
            title: 'Tidebreaker Set',
            skills: [
              { ...a16.skills[0]!, id: 's2_crater', source: 'Item:43:Fortified Hammer', sourceItemId: undefined },
              { ...tb.skills[0]!, id: 's2_anchor', source: 'Item:17:Tidebreaker, Pointed Maul', sourceItemId: undefined },
            ],
            mainSkillGroupId: 's2_anchor',
          },
        ],
        activeSkillSetIndex: 0,
        equipped: { 'Weapon 1': item16.id },
        activeItemSetIndex: 0,
        itemSets: [item16, itemTb].map((it, i) => ({
          id: String(i + 1),
          title: `Set ${i + 1}`,
          weaponSet: 1 as const,
          equipped: { 'Weapon 1': it.id },
        })),
      }),
    );
    const dualSwitched: Build = {
      ...switchToItemSet2(dualLoadoutImported),
      activeSkillSetIndex: 1,
      skills: dualLoadoutImported.skillSets![1]!.skills.map((g) => ({ ...g })),
      mainSkillGroupId: dualLoadoutImported.skillSets![1]!.mainSkillGroupId,
    };

    const switchedXmlCases = [
      {
        id: 'imported-two-hammers',
        xml: buildToPobXml(switchToItemSet2(twoHammersImported)),
        expectedXmlSource: 'Item:1:Fortified Hammer',
        skillSetId: 1,
        expectedOnLoadSet2: ['Weapon 1 | Crater | 18 | 1 | -'],
        expectedOnReturnSet1: ['Weapon 1 | Crater | 16 | 2 | Execute III'],
      },
      {
        id: 'slot-only-two-hammers',
        xml: buildToPobXml(switchToItemSet2(slotOnlyTwoHammers)),
        expectedXmlSource: 'Item:1:Fortified Hammer',
        skillSetId: 1,
        expectedOnLoadSet2: ['Weapon 1 | Crater | 18 | 1 | -'],
        expectedOnReturnSet1: ['Weapon 1 | Crater | 16 | 2 | Execute III'],
      },
      {
        id: 'equal-level-two-hammers',
        xml: buildToPobXml(switchToItemSet2(equalHammersImported)),
        expectedXmlSource: 'Item:1:Fortified Hammer',
        skillSetId: 1,
        expectedOnLoadSet2: ['Weapon 1 | Crater | 18 | 1 | -'],
        expectedOnReturnSet1: ['Weapon 1 | Crater | 18 | 2 | Execute III'],
      },
      {
        id: 'dual-itemset-and-skillset-tidebreaker',
        xml: buildToPobXml(dualSwitched),
        expectedXmlSource: 'Item:1:Fortified Hammer',
        skillSetId: 2,
        expectedOnLoadSet2: ['Weapon 1 | Anchor Drop | 3 | 2 | Minion Pact I'],
        expectedOnReturnSet1: ['Weapon 1 | Crater | 16 | 2 | Execute III'],
      },
    ] as const;

    for (const c of switchedXmlCases) {
      expect(c.xml).toContain(`source="${c.expectedXmlSource}"`);
    }
    expect(switchedXmlCases[3]!.xml).toContain('source="Item:2:Tidebreaker, Pointed Maul"');

    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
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
      '  local s, e, tag = input:find("<<<CASE:([^>]+)>>>\\n", pos)',
      '  if not s then break end',
      '  local es, ee = input:find("\\n<<<END>>>", e + 1, true)',
      '  local xml = input:sub(e + 1, es - 1)',
      '  pos = ee + 1',
      '  loadBuildFromXML(xml, tag)',
      '  runCallback("OnFrame")',
      '  assert(not (__mainObject__ and __mainObject__.promptMsg), tostring(__mainObject__ and __mainObject__.promptMsg))',
      '  dumpGroups(tag .. ":set2")',
      '  build.itemsTab:SetActiveItemSet(1)',
      '  runCallback("OnFrame")',
      '  dumpGroups(tag .. ":set1")',
      '  build.itemsTab:SetActiveItemSet(2)',
      '  runCallback("OnFrame")',
      '  dumpGroups(tag .. ":set2_again")',
      '  build.itemsTab:SetActiveItemSet(1)',
      '  runCallback("OnFrame")',
      '  dumpGroups(tag .. ":set1_again")',
      'end',
    ].join('\n');

    const stdinText = switchedXmlCases.map((c) => `<<<CASE:${c.id}>>>\n${c.xml}\n<<<END>>>`).join('\n');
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

    for (const c of switchedXmlCases) {
      expect(readPhase(`${c.id}:set2`)).toEqual([...c.expectedOnLoadSet2]);
      expect(readPhase(`${c.id}:set1`)).toEqual([...c.expectedOnReturnSet1]);
      expect(readPhase(`${c.id}:set2_again`)).toEqual([...c.expectedOnLoadSet2]);
      expect(readPhase(`${c.id}:set1_again`)).toEqual([...c.expectedOnReturnSet1]);
    }
  });
});

describe('passive socket indices (#3008)', () => {
  const jewel = (id: string, x: number): GggRawItem => ({ id, x, baseType: 'Ruby', inventoryId: 'PassiveJewels' });
  const gear = [{ baseType: 'Fortified Hammer', inventoryId: 'Weapon', id: 'hammer' }];
  it.each([true, false])('ignores invalid and occupied indices with spare socket = %s', spare => {
    const hashes = spare ? [344] : [];
    const { build } = profile([{ typeLine: 'Spark' }], gear,
      [jewel('unknown', 999), jewel('valid', 0), jewel('duplicate', 0)], hashes);
    expect(build.tree.socketedJewels).toEqual({ 26725: 'ggg_valid' });
    expect(build.tree.allocatedNodeIds).toEqual([data.getTreeForGame('poe2').classStartNodeIds.Warrior, ...hashes, 26725]);
    expect(Object.keys(build.items)).toEqual(['ggg_hammer', 'ggg_valid']);
    expect(build.equipped).toEqual({ 'Weapon 1': 'ggg_hammer' });
    expect(build.skills[0]!.gems[0]!.gemId).toBe('poe2_spark');
  });

  it.each([true, false])('skips index zero when the corresponding node is absent, spare socket = %s', spare => {
    const tree = data.getTreeForGame('poe2');
    const nodes = { ...tree.nodes };
    delete nodes[26725];
    const mock = vi.spyOn(data, 'getTreeForGame').mockReturnValue({ ...tree, nodes });
    try {
      const { build } = profile([{ typeLine: 'Spark' }], gear,
        [jewel('unknown', 999), jewel('missing', 0), jewel('known', 1)], spare ? [344] : []);
      expect(build.tree.socketedJewels).toEqual({ 36634: 'ggg_known' });
      expect(build.tree.allocatedNodeIds).not.toContain(26725);
      expect(Object.keys(build.items)).toEqual(['ggg_hammer', 'ggg_known']);
    } finally {
      mock.mockRestore();
    }
  });
});

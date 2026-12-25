import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KeywordFlag, type Build, type EquipmentSlotId, type Item, type PassiveNode, type PassiveTreeData, type Poe2RunesDataset } from '@webpob/core';
import {
  createEmptyBuild,
  findGemByName,
  getGemById,
  getGameRuntimeConstants,
  getRuleset,
  loadOfficialGameConstants,
  POE1_RULESET,
  POE2_RULESET,
  POE2_RUNE_ZH_CN_NAMES,
  registerDataManifest,
  registerGameConstants,
  registerGemsData,
  registerTreeData,
  resetDataCdnState,
  resetGameConstants,
  resolvePoe2RuneNameToEn,
  type CompactBaseItemsPayload,
  type CompactGemsPayload,
  type DataManifest,
  type GameConstantsOverride,
  type LocaleOverlayPack,
} from '@webpob/data';
import { calculateBuild } from '../engine.js';
import { discoverGrantedSkills, reconcileGrantedSkillGroups } from '../grantedSkills.js';
import { getPoe2JewelRadiusPx } from './jewelAndTreePoe2.js';

const dataRoot = new URL('../../../../apps/web/public/data/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json', dataRoot), 'utf8')) as DataManifest;
const constantsBytes = readFileSync(new URL('poe2-constants.json', dataRoot));
const officialConstants = JSON.parse(constantsBytes.toString('utf8')) as GameConstantsOverride & {
  game: string;
  source: string;
};

afterEach(() => {
  resetGameConstants();
  registerDataManifest(null);
  resetDataCdnState();
  vi.unstubAllGlobals();
});

describe('externalized GameConstants registry', () => {
  it('ships 1.0.1.1.2 constants with a matching manifest content hash and zero ruleset drift', () => {
    expect(manifest.games.poe2.constants).toBe('poe2-constants.json');
    expect(manifest.hashes?.['poe2-constants.json']).toBe(createHash('sha256').update(constantsBytes).digest('hex').slice(0, 10));
    expect(officialConstants).toEqual({
      game: 'poe2', version: '1.0.1.1.2', source: 'ggg-cdn:1.0.1.1.2',
      maxCritChance: 100, esRechargeRatePct: 12.5, esRechargeDelaySec: 4, baseTrapLimit: 7,
      jewelRadiusPx: { Small: 840, Medium: 966, Large: 1092, VeryLarge: 1260, Massive: 1260 },
      ruleset: {
        baseLife: 16, baseMana: 30, lifePerLevel: 12, manaPerLevel: 4, baseEvasion: 7,
        accuracyPerLevel: 6, maxBlockChance: 50, defaultMaxResist: 75, baseCritMultiplier: 200,
      },
    });
    expect(POE2_RULESET).toMatchObject(officialConstants.ruleset!);
    registerGameConstants('poe2', officialConstants);
    expect(getRuleset('poe2')).toEqual(POE2_RULESET);
    expect(getRuleset('poe2').equipmentSlots.filter(slot => slot.startsWith('Charm '))).toEqual([
      'Charm 1', 'Charm 2', 'Charm 3', 'Charm 4', 'Charm 5', 'Charm 6',
    ]);
  });

  it('keeps jewel distances specific to the selected tree after registering current constants', () => {
    registerGameConstants('poe2', officialConstants);
    const labels = ['Small', 'Medium', 'Large', 'Very Large', 'Massive'] as const;
    expect(labels.map(label => getPoe2JewelRadiusPx(label, '0_5'))).toEqual([1200, 1380, 1560, 1800, 1800]);
    expect(labels.map(label => getPoe2JewelRadiusPx(label, '1_0'))).toEqual([840, 966, 1092, 1260, 1260]);
  });

  it('overrides ruleset and runtime constants independently for each game and restores defaults', () => {
    const poe1Before = getRuleset('poe1');
    registerGameConstants('poe2', {
      version: '1.0-test', ruleset: { baseLife: 66, maxBlockChance: 60 },
      maxCritChance: 95, esRechargeRatePct: 15, esRechargeDelaySec: 3.5,
      jewelRadiusPx: { Large: 1700 },
    });
    expect(getRuleset('poe2')).toMatchObject({ baseLife: 66, maxBlockChance: 60, manaPerLevel: 4 });
    expect(getGameRuntimeConstants('poe2')).toEqual({
      maxCritChance: 95, esRechargeRatePct: 15, esRechargeDelaySec: 3.5, jewelRadiusPx: { Large: 1700 },
    });
    expect(getRuleset('poe1')).toBe(poe1Before);
    expect(getGameRuntimeConstants('poe1')).toEqual({ maxCritChance: 100, esRechargeRatePct: 33.3, esRechargeDelaySec: 2 });
    registerGameConstants('poe1', { ruleset: { baseLife: 99 }, maxCritChance: 90 });
    resetGameConstants('poe2');
    expect(getRuleset('poe2')).toBe(POE2_RULESET);
    expect(getGameRuntimeConstants('poe2')).toEqual({ maxCritChance: 100, esRechargeRatePct: 12.5, esRechargeDelaySec: 4 });
    expect(getRuleset('poe1').baseLife).toBe(99);
    resetGameConstants();
    expect(getRuleset('poe1')).toBe(POE1_RULESET);
    expect(getGameRuntimeConstants('poe1').maxCritChance).toBe(100);
  });

  it('invalidates merged ruleset caches, copies registrations and allows explicitly clearing an override', () => {
    const override: GameConstantsOverride = { ruleset: { baseLife: 80 }, jewelRadiusPx: { Large: 1600 } };
    registerGameConstants('poe2', override);
    const first = getRuleset('poe2');
    expect(getRuleset('poe2')).toBe(first);
    override.ruleset!.baseLife = 900;
    override.jewelRadiusPx!.Large = 900;
    expect(getRuleset('poe2').baseLife).toBe(80);
    const runtime = getGameRuntimeConstants('poe2');
    runtime.jewelRadiusPx!.Large = 500;
    expect(getGameRuntimeConstants('poe2').jewelRadiusPx?.Large).toBe(1600);
    registerGameConstants('poe2', { ruleset: { baseLife: 81 } });
    expect(getRuleset('poe2')).not.toBe(first);
    expect(getRuleset('poe2').baseLife).toBe(81);
    registerGameConstants('poe2', null);
    expect(getRuleset('poe2')).toBe(POE2_RULESET);
  });

  it('loads a hashed manifest asset once across simultaneous calls', async () => {
    registerDataManifest(manifest);
    const fetcher = vi.fn(async () => new Response(JSON.stringify(officialConstants)));
    vi.stubGlobal('fetch', fetcher);
    const loaded = await Promise.all([loadOfficialGameConstants('poe2'), loadOfficialGameConstants('poe2')]);
    expect(loaded).toEqual([officialConstants, officialConstants]);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(`/data/poe2-constants.json?v=${manifest.hashes!['poe2-constants.json']}`);
    await loadOfficialGameConstants('poe2');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(getGameRuntimeConstants('poe2')).toMatchObject({ baseTrapLimit: 7, jewelRadiusPx: { Large: 1092 } });
  });

  it('accepts legacy constants without a trap limit', async () => {
    registerDataManifest(manifest);
    const legacy = { version: '0.5.5.10', maxCritChance: 95 };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(legacy))));
    expect(await loadOfficialGameConstants('poe2')).toEqual(legacy);
    expect(getGameRuntimeConstants('poe2').baseTrapLimit).toBeUndefined();
  });

  it('keeps built-in defaults when constants are absent or fetch is unavailable', async () => {
    registerDataManifest(manifest);
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    expect(await loadOfficialGameConstants('poe1')).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', undefined);
    expect(await loadOfficialGameConstants('poe2')).toBeNull();
    expect(getRuleset('poe2')).toBe(POE2_RULESET);
  });

  it('retries an offline request without making constants mandatory', async () => {
    registerDataManifest(manifest);
    const fetcher = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(new Response(JSON.stringify(officialConstants)));
    vi.stubGlobal('fetch', fetcher);
    expect(await loadOfficialGameConstants('poe2')).toBeNull();
    expect(getGameRuntimeConstants('poe2').jewelRadiusPx).toBeUndefined();
    expect(await loadOfficialGameConstants('poe2')).toEqual(officialConstants);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([
    [], null, { game: 'poe1' }, { maxCritChance: '95' }, { ruleset: { baseLife: null } },
    { ruleset: { equipmentSlots: [] } }, { jewelRadiusPx: { Large: -100 } },
    { baseTrapLimit: 0 }, { baseTrapLimit: -1 }, { baseTrapLimit: 1.5 }, { baseTrapLimit: '7' }, { baseTrapLimit: null },
  ].map(payload => ({ payload })))('ignores malformed or cross-game payload $payload', async ({ payload }) => {
    registerDataManifest(manifest);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(payload))));
    expect(await loadOfficialGameConstants('poe2')).toBeNull();
    expect(getRuleset('poe2')).toBe(POE2_RULESET);
  });

  it.each(['reset', 'register'] as const)('does not let an in-flight load undo an explicit %s', async operation => {
    registerDataManifest(manifest);
    let deliver!: (response: Response) => void;
    const started = vi.fn(() => new Promise<Response>(resolve => { deliver = resolve; }));
    vi.stubGlobal('fetch', started);
    const pending = loadOfficialGameConstants('poe2');
    await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(1));
    if (operation === 'reset') resetGameConstants('poe2');
    else registerGameConstants('poe2', { ruleset: { baseLife: 90 } });
    deliver(new Response(JSON.stringify(officialConstants)));
    expect(await pending).toBeNull();
    expect(getRuleset('poe2').baseLife).toBe(operation === 'reset' ? 16 : 90);
  });
});

describe('PoE 2 1.0.1.1.2 catalog', () => {
  function read<T>(file: string): T {
    return JSON.parse(readFileSync(new URL(file, dataRoot), 'utf8'));
  }
  const tw = read<LocaleOverlayPack>('poe2-i18n-zh-TW.json');
  const { gems } = read<CompactGemsPayload>('poe2-gems.json');
  const gem = (name: string) => gems.find(g => g.en === name)!;

  it('preserves enriched amulet requirements, implicits and updated armour defences', () => {
    const { bases } = read<CompactBaseItemsPayload>('poe2-bases.json');
    expect(bases['Enriched Crimson Amulet']).toMatchObject({
      zh: '凝血赤红项链', i: 'Regenerate (1.5-3)% of maximum Life per second', rq: [52, 0, 0, 0],
    });
    expect(bases['Enriched Bloodstone Amulet']).toMatchObject({
      zh: '凝血血岩项链', i: '(5-7)% increased maximum Life', rq: [52, 0, 0, 0],
    });
    expect(tw.bases['Enriched Crimson Amulet']).toBe('濃郁赤紅護身符');
    expect(tw.bases['Enriched Bloodstone Amulet']).toBe('濃郁血石護身符');
    expect(bases['Runeforged Exquisite Vest']?.a).toEqual([0, 340, 0, 0, 142]);
    expect(bases['Runemastered Knight Armour']?.a).toEqual([175, 159, 0, 0, 130]);
    expect(bases['Runemastered Titan Mitts']?.a).toEqual([114, 0, 0, 0, 59]);
    expect(bases['Runemastered Studded Boots']?.a).toEqual([0, 133, 0, 0, 33]);
  });

  it('resolves Bat Idol in both Chinese locales and offers both slot effects', () => {
    const { runes } = read<Poe2RunesDataset>('poe2-runes.json');
    expect(runes?.['Bat Idol']).toMatchObject({
      boots: { type: 'Idol', levelReq: 50, lines: [expect.stringContaining('Drop Blood Ground')] },
      sceptre: { type: 'Idol', levelReq: 50, lines: [expect.stringContaining('Minions Leech 8%')] },
    });
    expect(POE2_RUNE_ZH_CN_NAMES['Bat Idol']).toBe('蝠影雕像');
    expect(tw.bases['Bat Idol']).toBe('蝙蝠魔偶');
    for (const name of ['蝠影雕像', '蝙蝠神像', '蝙蝠魔偶', '蝙蝠雕像']) expect(resolvePoe2RuneNameToEn(name)).toBe('Bat Idol');
  });

  it('limits the new supports to gas cloud and fragment skills and scopes magnitude to poison', () => {
    const payload = read<CompactGemsPayload>('poe2-gems.json');
    registerGemsData('poe2', payload);
    expect(gem('Toxic Residue')).toMatchObject({
      cat: 'support', zh: '余毒', zhTw: '毒性殘留', tier: 3, reqTypes: ['CreatesGasCloud'],
      cmods: [{ n: 'AilmentMagnitude', t: 'MORE', v: 15, k: KeywordFlag.Poison }],
    });
    expect(gem('Scattered Fragments')).toMatchObject({
      cat: 'support', zh: '碎片横飞', zhTw: '零星碎片', tier: 5, reqTypes: ['Fragment'],
      cmods: [{ n: 'ProjectileSpeed', t: 'MORE', v: 30 }],
    });
    for (const alias of ['余毒', '余毒辅助', '余毒（辅）', '剧毒残留', '剧毒残留辅助', '剧毒残留（辅）', '毒性殘留']) {
      expect(findGemByName('poe2', alias)?.id, alias).toBe('poe2_toxicresiduesupport');
    }
    for (const alias of ['碎片横飞', '碎片横飞辅助', '碎片横飞（辅）', '散射碎片', '散射碎片辅助', '散射碎片（辅）', '零星碎片']) {
      expect(findGemByName('poe2', alias)?.id, alias).toBe('poe2_scatteredfragmentssupport');
    }
    for (const name of ['Toxic Residue', 'Scattered Fragments']) {
      expect(tw.gems[gem(name).id]).toBe(gem(name).zhTw);
      expect(tw.gems[name]).toBe(gem(name).zhTw);
    }
  });

  it('updates trap damage and cooldowns, ammunition costs, spell tags and quality effects', () => {
    expect(gem('Multitrap').cmods).toEqual([
      { n: 'Damage', t: 'MORE', v: -20 }, { n: 'AdditionalCooldownUses', t: 'BASE', v: -1 },
    ]);
    expect(gem('Streamlined Rounds').sdata?.manaMultiplier).toBeUndefined();
    expect(gem('Detonate').stypes).toContain('Spell');
    expect(gem('Detonate').tags).toContain('spell');
    expect(gem('Living Bomb').qmods).toEqual([{ k: 131072, n: 'AilmentMagnitude', t: 'MORE', v: 1.5 }]);
    expect(gem("Queen's Procession").cmods).toEqual([
      { n: 'AreaOfEffectRadius', t: 'BASE', v: 3.5 },
      { n: 'ImpaleHits', t: 'BASE', v: 2 },
      { n: 'ImpaleEffect', t: 'MORE', v: 200 },
      { n: 'Damage', t: 'MORE', v: 2, tags: [{ type: 'Multiplier', var: 'LocustStacks', limit: 50 }] },
    ]);
    for (const [name, expectedLv20Mc] of [
      ['Fragmentation Rounds', 42],
      ['Ice Shards', 6],
      ['Rapid Shot', 5],
      ['Galvanic Rounds', 7],
      ['Armour Piercing Rounds', 7],
      ['Shockburst Shards', 35],
    ] as const) {
      expect(gem(name).mc, `${name} Lv20 mc`).toBe(expectedLv20Mc);
    }
  });
});

function grantItem(id: string, slot: EquipmentSlotId, lines: string[]): Item {
  return { id, name: `Synthetic ${id}`, baseName: 'Test Base', rarity: 'UNIQUE', slotType: slot,
    quality: 0, implicits: lines, explicits: [] };
}

function grantBuild(game: Build['game'] = 'poe2'): Build {
  const build = createEmptyBuild(game);
  build.tree.allocatedNodeIds = [];
  build.skills = [];
  return build;
}

describe('support-linkable granted skills', () => {
  it.each(['poe1', 'poe2'] as const)('%s discovers equipped unique grants, markup, triggers and uncatalogued skills', game => {
    const build = grantBuild(game);
    const skill = game === 'poe1' ? 'Arc' : 'Spark';
    const item = grantItem('grant', 'Amulet', [
      `{crafted}Grants Skill: Level 18 [${skill}|${skill}]`,
      `Grants Level 18 ${skill} Skill`,
      'Triggers Level 20 Geyser on Flask Use',
      'Triggers Level 20 Socketed Spells on Hit',
    ]);
    build.items[item.id] = item;
    build.equipped.Amulet = item.id;
    const found = discoverGrantedSkills(build);
    expect(found.map(entry => entry.skillNameRaw)).toEqual([skill, 'Geyser']);
    expect(found[0]).toMatchObject({ sourceKind: 'item', slot: 'Amulet', level: 18 });
    expect(found[0]!.gem?.name.en).toBe(skill);
    expect(found[1]).toMatchObject({ level: 20, sourceTag: 'Item:Amulet:Synthetic grant' });
    expect(build.skills).toEqual([]);
  });

  it('respects equipped state, weapon swaps and all six active Charm toggles', () => {
    const build = grantBuild();
    for (const slot of ['Weapon 1', 'Weapon 1 Swap', 'Charm 1', 'Charm 6'] as const) {
      const item = grantItem(slot, slot, ['Grants Skill: Level 12 Spark']);
      build.items[item.id] = item;
      build.equipped[slot] = item.id;
    }
    build.items.unused = grantItem('unused', 'Helmet', ['Grants Skill: Unequipped Skill']);
    build.activeFlaskSlots = { 'Charm 1': false, 'Charm 6': true };
    expect(discoverGrantedSkills(build).map(entry => entry.slot)).toEqual(['Weapon 1', 'Charm 6']);
    expect(discoverGrantedSkills(build).map(entry => entry.weaponSets)).toEqual([[1], [1, 2, 3]]);
    build.activeWeaponSet = 2;
    expect(discoverGrantedSkills(build).map(entry => entry.slot)).toEqual(['Weapon 1 Swap', 'Charm 6']);
    expect(discoverGrantedSkills(build)[0]!.weaponSets).toEqual([2]);
  });

  it('discovers allocated ascendancy and passive nodes from the requested tree and active weapon set only', () => {
    const node = (id: number, stats: string[], ascendancyId?: string): PassiveNode => ({
      id, stats, ascendancyId, name: { en: `Node ${id}`, zh: `节点 ${id}`, zhTw: `節點 ${id}` },
      kind: 'notable', x: 0, y: 0, adjacent: [],
    });
    const tree: PassiveTreeData = { game: 'poe2', version: 'constants-grants-test', classStartNodeIds: {}, nodes: {
      1: node(1, ['Grants Skill: Spark'], 'Stormweaver'),
      2: node(2, ['Grants Skill: Level 8 Geyser']),
      3: node(3, ['Grants Skill: Level 10 Inactive Skill']),
      4: node(4, ['Grants Skill: Unallocated Skill']),
    } };
    registerTreeData(tree);
    const build = grantBuild();
    build.tree.treeVersion = tree.version;
    build.tree.allocatedNodeIds = [1];
    build.tree.weaponSet1NodeIds = [1, 2];
    build.tree.weaponSet2NodeIds = [3];
    const found = discoverGrantedSkills(build);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ sourceKind: 'ascendancy', sourceNodeId: 1, level: 20, sourceTag: 'Ascendancy:Node 1', weaponSets: [1, 2, 3] });
    expect(found[1]).toMatchObject({ sourceKind: 'passive', sourceNodeId: 2, level: 8, weaponSets: [1] });
    build.activeWeaponSet = 2;
    expect(discoverGrantedSkills(build).map(entry => entry.skillNameRaw)).toEqual(['Spark', 'Inactive Skill']);
  });

  it('matches linked groups by skill and source rather than hiding every skill from the same item', () => {
    const build = grantBuild();
    const item = grantItem('dual', 'Amulet', ['Grants Skill: Level 18 Spark', 'Grants Skill: Level 20 Geyser']);
    build.items[item.id] = item;
    build.equipped.Amulet = item.id;
    const spark = discoverGrantedSkills(build)[0]!;
    build.skills.push({ id: 'linked-spark', label: 'Spark', enabled: true, source: spark.sourceTag,
      gems: [{ instanceId: 'spark', gemId: spark.gem!.id, level: 18, quality: 0, enabled: true, fromItem: true }] });
    const linked = discoverGrantedSkills(build);
    expect(linked[0]!.alreadyLinkedGroupId).toBe('linked-spark');
    expect(linked[1]!.alreadyLinkedGroupId).toBeUndefined();
  });

  it('does not deduplicate identical skills granted by different equipment slots', () => {
    const build = grantBuild();
    for (const slot of ['Ring 1', 'Ring 2'] as const) {
      const item = grantItem(slot, slot, ['Grants Skill: Level 12 Spark']);
      build.items[item.id] = item;
      build.equipped[slot] = item.id;
    }
    const first = discoverGrantedSkills(build)[0]!;
    build.skills.push({ id: 'ring-one', label: 'Spark', enabled: true, source: first.sourceTag, slot: 'Ring 1',
      gems: [{ instanceId: 'spark', gemId: first.gem!.id, level: 12, quality: 0, enabled: true, fromItem: true }] });
    expect(discoverGrantedSkills(build).map(entry => entry.alreadyLinkedGroupId)).toEqual(['ring-one', undefined]);
    delete build.skills[0]!.source;
    expect(discoverGrantedSkills(build).map(entry => entry.alreadyLinkedGroupId)).toEqual(['ring-one', undefined]);
    build.skills[0]!.source = 'Item:1:Synthetic Ring 1';
    expect(discoverGrantedSkills(build).map(entry => entry.alreadyLinkedGroupId)).toEqual(['ring-one', undefined]);
  });

  it('reconciles linked granted groups when unequipping items or changing granted levels while preserving manual groups', () => {
    const build = grantBuild();
    const item = grantItem('belt1', 'Belt', ['Grants Skill: Level 12 Spark']);
    build.items[item.id] = item;
    build.equipped.Belt = item.id;
    const grant = discoverGrantedSkills(build)[0]!;
    build.skills = [
      {
        id: 'manual_group',
        label: 'Manual Spark',
        enabled: true,
        gems: [{ instanceId: 'm1', gemId: grant.gem!.id, level: 20, quality: 0, enabled: true }],
      },
      {
        id: 'sg_grant_test1',
        label: 'Spark',
        enabled: true,
        source: grant.sourceTag,
        slot: 'Belt',
        gems: [{ instanceId: 'g1', gemId: grant.gem!.id, level: 12, quality: 0, enabled: true, fromItem: true }],
      },
    ];
    build.mainSkillGroupId = 'sg_grant_test1';

    // Upgrade item granted level 12 -> 18: linked group level refreshes automatically.
    const upgraded = reconcileGrantedSkillGroups({
      ...build,
      items: { ...build.items, [item.id]: { ...item, implicits: ['Grants Skill: Level 18 Spark'], explicits: [] } },
    });
    expect(upgraded.skills.find((g) => g.id === 'sg_grant_test1')?.gems[0]?.level).toBe(18);
    expect(upgraded.skills.find((g) => g.id === 'manual_group')).toBeDefined();

    // Unequip granting item: stale linker group is removed and mainSkillGroupId falls back to manual_group.
    const unequipped = reconcileGrantedSkillGroups({ ...upgraded, equipped: {} });
    expect(unequipped.skills.map((g) => g.id)).toEqual(['manual_group']);
    expect(unequipped.mainSkillGroupId).toBe('manual_group');
  });

  it('retains linked granted groups and their supports across weapon-set swaps and toggled flasks/charms', () => {
    const tree: PassiveTreeData = {
      game: 'poe2',
      version: 'reconcile-swap-test',
      classStartNodeIds: {},
      nodes: {
        11: {
          id: 11,
          stats: ['Grants Skill: Level 14 Spark'],
          name: { en: 'Node 11', zh: '节点 11', zhTw: '節點 11' },
          kind: 'notable',
          x: 0,
          y: 0,
          adjacent: [],
        },
      },
    };
    registerTreeData(tree);
    const build = grantBuild();
    build.tree.treeVersion = tree.version;
    build.tree.weaponSet1NodeIds = [11];
    const sceptre = grantItem('w1', 'Weapon 1', ['Grants Skill: Level 15 Spark']);
    const charm = grantItem('ch1', 'Charm 1', ['Grants Skill: Level 10 Spark']);
    build.items = { [sceptre.id]: sceptre, [charm.id]: charm };
    build.equipped = { 'Weapon 1': sceptre.id, 'Charm 1': charm.id };
    build.activeFlaskSlots = { 'Charm 1': true };
    const grants = discoverGrantedSkills(build);
    expect(grants).toHaveLength(3);
    build.skills = grants.map((grant, idx) => ({
      id: `sg_grant_keep_${idx}`,
      label: grant.skillNameRaw,
      enabled: true,
      source: grant.sourceTag,
      ...(grant.slot ? { slot: grant.slot } : {}),
      ...(grant.weaponSets ? { weaponSets: grant.weaponSets } : {}),
      gems: [
        { instanceId: `g_${idx}`, gemId: grant.gem!.id, level: grant.level, quality: 0, enabled: true, fromItem: true },
        { instanceId: `sup_${idx}`, gemId: 'poe2_sup_controlled_destruction', level: 20, quality: 0, enabled: true },
      ],
    }));
    build.mainSkillGroupId = 'sg_grant_keep_0';

    // Swap to Weapon Set 2 and toggle Charm 1 inactive: all 3 granted groups & supports MUST stay intact!
    const swapped = reconcileGrantedSkillGroups({
      ...build,
      activeWeaponSet: 2,
      activeFlaskSlots: { 'Charm 1': false },
    });
    expect(swapped.skills).toHaveLength(3);
    expect(swapped.skills.every((g) => g.gems.length === 2)).toBe(true);
    expect(swapped.mainSkillGroupId).toBe('sg_grant_keep_0');
  });
});

describe('PoE 2 1.0 P1 hardening: compact gem hydration, runtime crit cap, and constants timeout', () => {
  it('hydrates inheritMainSkillDamageTag from CompactGemsPayload via registerGemsData', () => {
    registerGemsData('poe2', {
      game: 'poe2',
      count: 1,
      gems: [
        {
          id: 'poe2_sup_dynamic_hydration_test',
          en: 'Dynamic Hydration Support',
          cat: 'support',
          color: 'red',
          tags: ['support'],
          inheritMainSkillDamageTag: true,
          st: ['20% more Damage'],
        },
      ],
    });
    expect(getGemById('poe2', 'poe2_sup_dynamic_hydration_test')?.inheritMainSkillDamageTag).toBe(true);
  });

  it('applies registered maxCritChance runtime constant in calculateBuild', () => {
    registerGemsData('poe2', {
      game: 'poe2',
      count: 1,
      gems: [
        {
          id: 'poe2_runtime_crit_cap_spell',
          en: 'Runtime Crit Cap Spell',
          cat: 'active',
          color: 'blue',
          tags: ['spell'],
          stypes: ['Spell', 'Damage', 'Hit'],
          ct: 1,
          cc: 25,
          bd: { Fire: [100, 100] },
        },
      ],
    });
    const build = grantBuild();
    build.skills = [
      {
        id: 'main',
        label: 'Crit Cap Spell',
        enabled: true,
        gems: [{ instanceId: 'g1', gemId: 'poe2_runtime_crit_cap_spell', level: 1, quality: 0, enabled: true }],
      },
    ];
    build.mainSkillGroupId = 'main';
    build.config.customMods = '100% increased Critical Hit Chance';
    expect(calculateBuild(build).offence.critChance).toBeCloseTo(50, 2);

    registerGameConstants('poe2', { maxCritChance: 10 });
    expect(calculateBuild(build).offence.critChance).toBeCloseTo(10, 2);

    resetGameConstants('poe2');
    expect(calculateBuild(build).offence.critChance).toBeCloseTo(50, 2);
  });

  it('bounds loadOfficialGameConstants when an optional constants fetch stalls', async () => {
    registerDataManifest(manifest);
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    const result = await loadOfficialGameConstants('poe2', '/data', 25);
    expect(result).toBeNull();
  });

  it('reconciles contradictory slot+item references, absent item IDs, and legitimate slotless numeric grants consistently with eligibility', async () => {
    const { isSkillGroupValidForActiveWeaponSet } = await import('../skillGroupEligibility.js');
    const build = grantBuild();
    const mainMaul = {
      ...grantItem('imp_item_1', 'Weapon 1', ['Grants Skill: Level 10 Spark']),
      name: 'Tidebreaker',
      baseName: 'Pointed Maul',
      rarity: 'UNIQUE' as const,
    };
    const swapMaul = {
      ...grantItem('imp_item_2', 'Weapon 1 Swap', ['Grants Skill: Level 10 Spark']),
      name: 'Tidebreaker',
      baseName: 'Pointed Maul',
      rarity: 'UNIQUE' as const,
    };
    build.items = { [mainMaul.id]: mainMaul, [swapMaul.id]: swapMaul };
    build.equipped = { 'Weapon 1': mainMaul.id, 'Weapon 1 Swap': swapMaul.id };

    // 1) Conflicting slot (`Weapon 1`) and numeric item ID (`Item:2:...` pointing to swap item):
    //    neither slot grant is marked linked, matching `isSkillGroupValidForActiveWeaponSet === false`.
    build.skills = [
      {
        id: 'conflict_grp',
        label: 'Spark',
        enabled: true,
        slot: 'Weapon 1',
        source: 'Item:2:Tidebreaker, Pointed Maul',
        gems: [{ instanceId: 'g1', gemId: 'poe2_spark', level: 10, quality: 0, enabled: true, fromItem: true }],
      },
    ];
    for (const set of [1, 2] as const) {
      build.activeWeaponSet = set;
      expect(isSkillGroupValidForActiveWeaponSet(build, build.skills[0]!)).toBe(false);
    }
    expect(
      discoverGrantedSkills(build, { includeInactive: true }).map((g) => [g.slot, g.alreadyLinkedGroupId]),
    ).toEqual([
      ['Weapon 1', undefined],
      ['Weapon 1 Swap', undefined],
    ]);

    // 2) Absent numeric item ID (`Item:999:Unknown`): not linked to any equipped grant.
    build.skills = [
      {
        ...build.skills[0]!,
        id: 'absent_grp',
        source: 'Item:999:Unknown',
      },
    ];
    expect(
      discoverGrantedSkills(build, { includeInactive: true }).map((g) => [g.slot, g.alreadyLinkedGroupId]),
    ).toEqual([
      ['Weapon 1', undefined],
      ['Weapon 1 Swap', undefined],
    ]);

    // 3) Legitimate slotless numeric match (`slot: undefined`, `source: 'Item:2:Tidebreaker, Pointed Maul'`):
    //    links solely to `Weapon 1 Swap` (`imp_item_2`) and leaves `Weapon 1` unlinked.
    build.skills = [
      {
        id: 'slotless_swap_grp',
        label: 'Spark',
        enabled: true,
        source: 'Item:2:Tidebreaker, Pointed Maul',
        gems: [{ instanceId: 'g1', gemId: 'poe2_spark', level: 10, quality: 0, enabled: true, fromItem: true }],
      },
    ];
    expect(
      discoverGrantedSkills(build, { includeInactive: true }).map((g) => [g.slot, g.alreadyLinkedGroupId]),
    ).toEqual([
      ['Weapon 1', undefined],
      ['Weapon 1 Swap', 'slotless_swap_grp'],
    ]);
    build.activeWeaponSet = 1;
    expect(isSkillGroupValidForActiveWeaponSet(build, build.skills[0]!)).toBe(false);
    build.activeWeaponSet = 2;
    expect(isSkillGroupValidForActiveWeaponSet(build, build.skills[0]!)).toBe(true);
  });
});

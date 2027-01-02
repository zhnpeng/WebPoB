import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, CalcAllySummary, CalcOutput, Locale } from '@webpob/core';
import { calculateBuild } from '@webpob/calc';
import { t } from '@webpob/i18n';
import {
  createEmptyBuild,
  hydrateCompactTree,
  registerGemsData,
  registerLocaleOverlay,
  registerTreeData,
  registerUniques,
} from '@webpob/data';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import {
  addPartyBuffLinesToBuild,
  clearPartyBuffsInBuild,
  ensureAllySkillGroupMounted,
  formatAllyKindLabel,
  formatAllyNumber,
  formatAllyOriginLabel,
  hasAlliesWorkspace,
  resetAllyInPresenceToAutoInBuild,
  resolveAllyPresenceUiState,
  resolveWorkspaceAllies,
  selectAllyMountedSkillPartInBuild,
  setAllyAsMainSkillInBuild,
  setNearbyAlliesCountInBuild,
  toggleAllyFullDpsInBuild,
  toggleAllyInPresenceInBuild,
  toggleCompanionInPresenceInBuild,
  updateAllyCountInBuild,
} from './alliesWorkspace';
import { AlliesTab } from '../components/AlliesTab';

const mockStore = vi.hoisted(() => ({
  locale: 'zh-CN' as Locale,
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  setActiveTab: vi.fn(),
  transformBuild: vi.fn(),
}));

vi.mock('../store/useWebPobStore', () => ({
  useWebPobStore: () => mockStore,
}));

beforeAll(() => {
  const read = (file: string) =>
    JSON.parse(readFileSync(new URL(`../../public/data/${file}.json`, import.meta.url), 'utf8'));
  registerGemsData('poe1', read('poe1-gems'));
  registerGemsData('poe2', read('poe2-gems'));
  registerTreeData(hydrateCompactTree(read('poe2-tree-1_0')));
  registerUniques(read('poe1-uniques'));
  registerLocaleOverlay('poe1', 'zh-TW', read('poe1-i18n-zh-TW'));
});

function makeSampleAlly(overrides: Partial<CalcAllySummary> = {}): CalcAllySummary {
  return {
    id: 'sg_beast:g_beast',
    groupId: 'sg_beast',
    gemInstanceId: 'g_beast',
    gemId: 'poe2_tamebeast',
    name: { en: 'Tame Beast', zh: '驯服野兽', zhTw: '馴服野獸' },
    kind: 'companion',
    level: 20,
    effectiveLevel: 22,
    quality: 20,
    sourceKind: 'gem',
    activeCount: 1,
    maxCount: 2,
    spiritReserved: 35,
    includeInFullDps: true,
    isMainSkill: false,
    monsterPickerKind: 'beast',
    selectedMonsterId: 'Metadata/Monsters/Beasts/Quadrilla',
    selectedMonsterName: {
      en: '[Beast|Quadrilla]',
      zh: '[Beast|四臂巨猿]',
      zhTw: '[Beast|四臂巨猿]',
    },
    perUnitDps: 18500,
    totalDps: 18500,
    hitDps: 16500,
    dotDps: 0,
    bleedDps: 2000,
    igniteDps: 0,
    poisonDps: 0,
    averageHit: 8250,
    speed: 2.0,
    critChance: 12.5,
    critMultiplier: 220,
    hitChance: 96,
    damageByType: {
      Physical: { min: 6000, max: 9000, average: 7500 },
      Fire: { min: 500, max: 1000, average: 750 },
      Cold: { min: 0, max: 0, average: 0 },
      Lightning: { min: 0, max: 0, average: 0 },
      Chaos: { min: 0, max: 0, average: 0 },
    },
    life: 14200,
    energyShield: 1800,
    armour: 4200,
    evasion: 1100,
    physDamageReduction: 38,
    blockChance: 15,
    spellBlockChance: 0,
    fireResist: 75,
    fireMaxResist: 75,
    coldResist: 75,
    coldMaxResist: 75,
    lightningResist: 75,
    lightningMaxResist: 75,
    chaosResist: 25,
    chaosMaxResist: 75,
    lifeRegen: 420,
    lifeLeechRate: 310,
    movementSpeedPct: 120,
    effectiveHitPool: 36500,
    maxHitTaken: {
      Physical: 19500,
      Fire: 54000,
      Cold: 54000,
      Lightning: 54000,
      Chaos: 18900,
    },
    supportGems: [
      {
        gemId: 'poe2_meatshield',
        name: { en: 'Meat Shield', zh: '肉盾辅助', zhTw: '肉盾輔助' },
        level: 20,
        quality: 0,
      },
    ],
    monsterMods: ['[Haste|Haste Aura]'],
    ...overrides,
  };
}

describe('PoE 2 Summon Squire mounted skills', () => {
  function makeSquireBuild() {
    const build = createEmptyBuild('poe2');
    build.classId = 'Duelist';
    build.ascendancyId = 'Knight';
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = [52006];
    build.skills = [{
      id: 'squire', label: 'Summon Squire', enabled: true, mainActiveSkillIndex: 2,
      gems: [
        { instanceId: 'summon', gemId: 'poe2_summonsquire', level: 1, quality: 0, enabled: true },
        { instanceId: 'whirl', gemId: 'poe2_whirlingassault', level: 20, quality: 0, enabled: true },
        { instanceId: 'thunder-off', gemId: 'poe2_fallingthunder', level: 20, quality: 0, enabled: false },
        { instanceId: 'thunder', gemId: 'poe2_fallingthunder', level: 20, quality: 0, enabled: true, skillPart: 1, statSetIndex: 1 },
      ],
    }];
    return build;
  }

  it('discovers the selected mounted payload and its localized parts before calculation', () => {
    const build = makeSquireBuild();
    const [ally] = resolveWorkspaceAllies(build);
    expect(ally).toMatchObject({
      gemInstanceId: 'summon',
      mountedSkillGemId: 'poe2_fallingthunder',
      mountedSkillGemInstanceId: 'thunder',
      mountedSkillName: { en: 'Falling Thunder', zh: '霹雳闪', zhTw: '崩雷鳴' },
      mountedSkillPartIndex: 1,
      mountedSkillParts: [
        { index: 1, label: { en: 'Melee Slam', zh: '近战敲击', zhTw: '近戰敲擊' } },
        { index: 2, label: { en: 'Projectiles (Power Charges)', zh: '闪电投射物 (吃暴击球)', zhTw: '閃電投射物 (吃暴擊球)' } },
      ],
    });
    build.skills[0]!.mainActiveSkillIndex = undefined;
    expect(resolveWorkspaceAllies(build)[0]?.mountedSkillGemInstanceId).toBe('whirl');
  });

  it('switches the mounted part in both views and leaves other gems untouched', () => {
    const build = makeSquireBuild();
    const [ally] = resolveWorkspaceAllies(build);
    const switched = selectAllyMountedSkillPartInBuild(build, ally!, 2.8);
    const gems = switched.skills[0]!.gems;
    expect(gems[3]).toMatchObject({ skillPart: 2, skillPartCalcs: 2, statSetIndex: 2, statSetIndexCalcs: 2 });
    expect(gems.slice(0, 3)).toEqual(build.skills[0]!.gems.slice(0, 3));
    expect(build.skills[0]!.gems[3]!.skillPart).toBe(1);
    expect(resolveWorkspaceAllies(switched)[0]?.mountedSkillPartIndex).toBe(2);

    const withoutInstanceId = { ...ally!, mountedSkillGemInstanceId: undefined };
    const reset = selectAllyMountedSkillPartInBuild(switched, withoutInstanceId, Number.NaN);
    expect(reset.skills[0]!.gems[3]).toMatchObject({ skillPart: 1, skillPartCalcs: 1, statSetIndex: 1, statSetIndexCalcs: 1 });

    const withoutGemId = { ...withoutInstanceId, mountedSkillGemId: undefined };
    expect(selectAllyMountedSkillPartInBuild(build, withoutGemId, 2).skills[0]!.gems[1]).toMatchObject({
      instanceId: 'whirl', skillPart: 2, skillPartCalcs: 2,
    });
  });

  it('selects the mounted payload as main and preserves the group choice without an instance ID', () => {
    const build = makeSquireBuild();
    const [ally] = resolveWorkspaceAllies(build);
    const current = setAllyAsMainSkillInBuild(build, { ...ally!, mountedSkillGemInstanceId: undefined });
    expect(current.mainSkillGroupId).toBe('squire');
    expect(current.skills[0]?.mainActiveSkillIndex).toBe(2);

    build.skills[0]!.mainActiveSkillIndex = 1;
    const next = setAllyAsMainSkillInBuild(build, ally!);
    expect(next.mainSkillGroupId).toBe('squire');
    expect(next.skills[0]?.mainActiveSkillIndex).toBe(2);
    expect(resolveWorkspaceAllies(next)[0]).toMatchObject({ isMainSkill: true, mountedSkillGemInstanceId: 'thunder' });
  });
});

describe('alliesWorkspace visibility & Ally in Presence toggle transitions (#62)', () => {
  it('hides Allies workspace on pure solo spell/attack builds and shows it for active allies or party mods', () => {
    const solo = createEmptyBuild('poe2');
    solo.skills = [
      {
        id: 'sg_spark',
        label: 'Spark',
        enabled: true,
        gems: [{ instanceId: 'g1', gemId: 'poe2_spark', level: 20, quality: 0, enabled: true }],
      },
    ];
    const emptyCalc = createEmptyCalcOutput(solo);
    expect(hasAlliesWorkspace(solo, emptyCalc)).toBe(false);

    // 1. Shows when calc.allies has an entry (minion, companion, spectre, or item pet)
    const calcWithAlly: CalcOutput = { ...emptyCalc, allies: [makeSampleAlly()] };
    expect(hasAlliesWorkspace(solo, calcWithAlly)).toBe(true);

    // 2. Shows when importedPartyMods is non-empty even with 0 minions
    const withParty: Build = {
      ...solo,
      config: {
        ...solo.config,
        importedPartyMods: [
          { name: 'Speed', type: 'INC', value: 15, flags: 0, keywordFlags: 0, source: 'Party' },
        ],
      },
    };
    expect(hasAlliesWorkspace(withParty, emptyCalc)).toBe(true);
    expect(hasAlliesWorkspace(withParty, { ...emptyCalc, allies: [] })).toBe(true);
  });

  it('respects completed empty results and rejects stale Sceptre edits after displacement or swap', () => {
    const build = createEmptyBuild('poe2');
    build.tree.treeVersion = '1_0';
    build.items.sceptre = {
      id: 'sceptre', name: 'Rattling Sceptre', baseName: 'Rattling Sceptre',
      rarity: 'RARE', quality: 0, slotType: 'Weapon 2',
      implicits: ['Grants Skill: Level 14 Skeletal Warrior'], explicits: [],
    };
    build.items.bow = {
      id: 'bow', name: 'Shortbow', baseName: 'Shortbow', rarity: 'RARE', quality: 0,
      slotType: 'Weapon 1', implicits: [], explicits: [],
      weaponStats: {
        weaponType: 'Bow', twoHanded: true, physicalMin: 50, physicalMax: 90,
        attacksPerSecond: 1.2, critChance: 5,
      },
    };
    build.equipped['Weapon 2'] = 'sceptre';
    const pending = createEmptyCalcOutput(build);
    const grant = resolveWorkspaceAllies(build, pending)[0]!;
    expect(grant).toMatchObject({ gemId: 'poe2_skeletalwarrior', sourceKind: 'item' });
    expect(hasAlliesWorkspace(build, pending)).toBe(true);
    const empty = { ...pending, allies: [] };
    expect(hasAlliesWorkspace(build, empty)).toBe(false);
    expect(resolveWorkspaceAllies(build, empty)).toBe(empty.allies);

    const displaced: Build = { ...build, equipped: { ...build.equipped, 'Weapon 1': 'bow' } };
    const swapped: Build = { ...build, activeWeaponSet: 2 };
    for (const inactive of [displaced, swapped]) {
      const completed = calculateBuild(inactive);
      expect(completed.allies).toEqual([]);
      for (const calc of [pending, completed]) {
        expect(hasAlliesWorkspace(inactive, calc)).toBe(false);
        expect(resolveWorkspaceAllies(inactive, calc)).toEqual([]);
      }
      expect(ensureAllySkillGroupMounted(inactive, grant)).toBeNull();
      expect(updateAllyCountInBuild(inactive, grant, 3)).toBe(inactive);
      expect(toggleAllyFullDpsInBuild(inactive, grant, true)).toBe(inactive);
      expect(setAllyAsMainSkillInBuild(inactive, grant)).toBe(inactive);
    }
    const mounted = updateAllyCountInBuild(build, grant, 3);
    const mountedAlly = resolveWorkspaceAllies(mounted)[0]!;
    expect(mountedAlly.groupId).toBeTruthy();
    const afterBow = { ...mounted, equipped: displaced.equipped };
    expect(resolveWorkspaceAllies(afterBow)).toEqual([]);
    expect(toggleAllyFullDpsInBuild(afterBow, mountedAlly, true)).toBe(afterBow);
  });

  it.each(['poe1', 'poe2'] as const)('never shows a Bone Offering ally in %s', (game) => {
    const build = createEmptyBuild(game);
    build.skills[0]!.gems[0]!.gemId = `${game}_boneoffering`;
    const completed = calculateBuild(build);
    expect(completed.allies).toEqual([]);
    for (const calc of [createEmptyCalcOutput(build), completed]) {
      expect(hasAlliesWorkspace(build, calc)).toBe(false);
      expect(resolveWorkspaceAllies(build, calc)).toEqual([]);
    }
  });

  it('caps the Infernal Hound at one in both the mounted gem and count stepper', () => {
    const build = createEmptyBuild('poe2');
    build.classId = 'Witch';
    build.ascendancyId = 'Infernalist';
    build.tree.treeVersion = '1_0';
    build.tree.allocatedNodeIds = [17754];
    const calc = calculateBuild(build);
    const hound = calc.allies![0]!;
    expect(hound).toMatchObject({ gemId: 'poe2_ascendancysummoninfernalhound', maxCount: 1 });
    const updated = updateAllyCountInBuild(build, hound, 3);
    expect(updated.skills.at(-1)?.gems[0]).toMatchObject({ gemId: hound.gemId, count: 1 });
    for (const groupId of [undefined, 'unmounted']) {
      const ref = ensureAllySkillGroupMounted(build, { ...hound, groupId });
      expect(ref?.build.skills.at(-1)?.gems[0]?.gemId).toBe(hound.gemId);
    }
    expect(ensureAllySkillGroupMounted(build, { ...hound, grantKey: 'expired' })).toBeNull();
    const full = toggleAllyFullDpsInBuild(build, hound, true);
    expect(full.skills.at(-1)?.includeInFullDps).toBe(true);
    const main = setAllyAsMainSkillInBuild(build, hound);
    expect(main.mainSkillGroupId).toBe(main.skills.at(-1)?.id);
    const mounted = ensureAllySkillGroupMounted(build, hound)!;
    const linked = mounted.build.skills.find(group => group.id === mounted.groupId)!;
    linked.gems.push({ instanceId: 'support', gemId: 'poe2_meatshieldsupport', level: 1, quality: 0, enabled: true });
    expect(calculateBuild(mounted.build).allies?.[0]?.supportGems).toHaveLength(1);
    linked.enabled = false;
    expect(updateAllyCountInBuild(mounted.build, hound, 2)).toBe(mounted.build);
    const removed = { ...build, tree: { ...build.tree, allocatedNodeIds: [] } };
    expect(ensureAllySkillGroupMounted(removed, hound)).toBeNull();
    expect(toggleAllyFullDpsInBuild(removed, hound, true)).toBe(removed);
    Object.assign(mockStore, { build, calc, locale: 'en' });
    const html = renderToStaticMarkup(createElement(AlliesTab));
    expect(html).toMatch(/data-testid="ally-count-input"[^>]*max="1"/);
    expect(html).toMatch(/aria-label="Increase count"[^>]*disabled/);
  });

  it('selects the enabled PoE 1 summon for Main Skill and switches an already included group', () => {
    const build = createEmptyBuild('poe1');
    const group = build.skills[0]!;
    group.mainActiveSkillIndex = 1;
    group.gems = [
      { instanceId: 'zombie', gemId: 'poe1_raisezombie', enabled: true, level: 20, quality: 0 },
      { instanceId: 'off', gemId: 'poe1_raisezombie', enabled: false, level: 20, quality: 0 },
      { instanceId: 'support', gemId: 'poe1_supportminiondamage', enabled: true, level: 20, quality: 0 },
      { instanceId: 'skeletons', gemId: 'poe1_summonskeletons', enabled: true, level: 20, quality: 0 },
    ];
    const [zombie, skeletons] = resolveWorkspaceAllies(build);
    expect(skeletons?.isMainSkill).toBe(false);
    const main = setAllyAsMainSkillInBuild(build, skeletons!);
    expect(main.mainSkillGroupId).toBe(group.id);
    expect(main.skills[0]?.mainActiveSkillIndex).toBe(2);
    expect(main.skills[0]?.gems).toBe(group.gems);
    const first = toggleAllyFullDpsInBuild(build, zombie!, true);
    for (const initial of [build, first]) {
      const included = toggleAllyFullDpsInBuild(initial, skeletons!, true);
      expect(included.skills[0]).toMatchObject({ includeInFullDps: true, mainActiveSkillIndex: 2 });
      expect(included.skills[0]?.gems).toBe(group.gems);
      const allies = resolveWorkspaceAllies(included);
      expect(allies.map(a => a.includeInFullDps)).toEqual([false, true]);
      const excluded = toggleAllyFullDpsInBuild(included, allies[1]!, false);
      expect(excluded.skills[0]).toMatchObject({ includeInFullDps: false, mainActiveSkillIndex: 2 });
    }
    expect(group.mainActiveSkillIndex).toBe(1);
  });

  it('selects the PoE 2 active skill without switching the group on a Full DPS toggle', () => {
    const build = createEmptyBuild('poe2');
    const group = build.skills[0]!;
    group.mainActiveSkillIndex = 1;
    group.gems.push({ instanceId: 'warrior', gemId: 'poe2_skeletalwarrior', enabled: true, level: 14, quality: 0 });
    const warrior = resolveWorkspaceAllies(build)[0]!;
    expect(setAllyAsMainSkillInBuild(build, warrior).skills[0]?.mainActiveSkillIndex).toBe(2);
    expect(toggleAllyFullDpsInBuild(build, warrior, true).skills[0]?.mainActiveSkillIndex).toBe(1);
  });

  it('handles auto-default vs manual override transitions for allyInPresence and companionInPresence', () => {
    const build = createEmptyBuild('poe2');
    const calcWithTwoAllies: CalcOutput = {
      ...createEmptyCalcOutput(build),
      allies: [makeSampleAlly({ activeCount: 2 })],
      allyPresence: {
        allyInPresence: true,
        effectiveNearbyAllies: 2,
        isAutoDefault: true,
        autoDetectedAllyCount: 2,
        autoSources: [{ en: 'Tame Beast', zh: '驯服野兽', zhTw: '馴服野獸' }],
        hasCompanion: true,
        companionInPresence: true,
        isCompanionAutoDefault: true,
      },
    };

    // Auto-default active: undefined -> checked=true, effectiveCount=2
    const initial = resolveAllyPresenceUiState(build, calcWithTwoAllies);
    expect(initial).toMatchObject({
      explicitNearby: undefined,
      isAutoActive: true,
      effectiveCount: 2,
      checked: true,
      canResetToAuto: false,
      companionChecked: true,
      isCompanionAutoDefault: true,
    });

    // Unchecking writes multiplierNearbyAlly: 0 (explicit override to OFF)
    const unchecked = toggleAllyInPresenceInBuild(build, calcWithTwoAllies, false);
    expect(unchecked.config.rawInputs?.multiplierNearbyAlly).toBe(0);
    const uncheckedState = resolveAllyPresenceUiState(unchecked, calcWithTwoAllies);
    expect(uncheckedState).toMatchObject({
      explicitNearby: 0,
      isAutoActive: false,
      effectiveCount: 0,
      checked: false,
      canResetToAuto: true,
    });

    // Re-checking when active allies exist deletes multiplierNearbyAlly (returns to clean auto-default)
    const rechecked = toggleAllyInPresenceInBuild(unchecked, calcWithTwoAllies, true);
    expect(rechecked.config.rawInputs?.multiplierNearbyAlly).toBeUndefined();
    expect(resolveAllyPresenceUiState(rechecked, calcWithTwoAllies)).toMatchObject({
      isAutoActive: true,
      effectiveCount: 2,
      checked: true,
    });

    // Checking when NO active allies exist writes multiplierNearbyAlly: 1
    const emptyCalc = createEmptyCalcOutput(build);
    const manualOn = toggleAllyInPresenceInBuild(build, emptyCalc, true);
    expect(manualOn.config.rawInputs?.multiplierNearbyAlly).toBe(1);
    expect(resolveAllyPresenceUiState(manualOn, emptyCalc)).toMatchObject({
      explicitNearby: 1,
      effectiveCount: 1,
      checked: true,
    });

    // Numeric count clamping 0..100 + reset to auto
    const setFive = setNearbyAlliesCountInBuild(build, 5);
    expect(setFive.config.rawInputs?.multiplierNearbyAlly).toBe(5);
    const clampedHigh = setNearbyAlliesCountInBuild(build, 999);
    expect(clampedHigh.config.rawInputs?.multiplierNearbyAlly).toBe(100);
    const clampedLow = setNearbyAlliesCountInBuild(build, -4);
    expect(clampedLow.config.rawInputs?.multiplierNearbyAlly).toBe(0);
    const resetAuto = resetAllyInPresenceToAutoInBuild(setFive);
    expect(resetAuto.config.rawInputs?.multiplierNearbyAlly).toBeUndefined();

    // Companion in Presence toggle
    const compOff = toggleCompanionInPresenceInBuild(build, false);
    expect(compOff.config.rawInputs?.companionInPresence).toBe(false);
    expect(resolveAllyPresenceUiState(compOff, calcWithTwoAllies).companionChecked).toBe(false);
  });

  it('mounts an unmounted item-granted pet SkillGroup cleanly without duplicating on subsequent edits', () => {
    const build = createEmptyBuild('poe1');
    build.skills = [];
    build.items.fang = {
      id: 'fang',
      name: "Arakaali's Fang",
      baseName: 'Fiend Dagger',
      rarity: 'UNIQUE',
      quality: 20,
      slotType: 'Weapon 1',
      implicits: [],
      explicits: ['Triggers Level 1 Raise Spiders on Kill'],
    };
    build.equipped['Weapon 1'] = 'fang';

    const unmountedSpider: CalcAllySummary = makeSampleAlly({
      id: "grant:item:weapon 1:arakaali's fang|raise spiders",
      groupId: undefined,
      gemInstanceId: undefined,
      grantKey: "item:weapon 1:arakaali's fang|raise spiders",
      gemId: 'poe1_raisespiders',
      name: { en: 'Raise Spiders', zh: '召唤蜘蛛', zhTw: '召喚蜘蛛' },
      kind: 'itemMinion',
      level: 1,
      effectiveLevel: 1,
      quality: 0,
      sourceKind: 'item',
      sourceLabel: { en: "Arakaali's Fang", zh: '艾尔卡莉之牙', zhTw: '艾爾卡莉之牙' },
      slot: 'Weapon 1',
      activeCount: 10,
      maxCount: 20,
      includeInFullDps: false,
      monsterPickerKind: undefined,
      selectedMonsterId: undefined,
      selectedMonsterName: undefined,
    });

    const afterCount = updateAllyCountInBuild(build, unmountedSpider, 20);
    expect(afterCount.skills).toHaveLength(1);
    const mountedGroup = afterCount.skills[0]!;
    expect(mountedGroup.slot).toBe('Weapon 1');
    expect(mountedGroup.gems[0]?.fromItem).toBe(true);
    expect(mountedGroup.gems[0]?.count).toBe(20);

    // Subsequent toggle (even if caller still passes the pre-mount summary without groupId) MUST NOT duplicate!
    const afterFullDps = toggleAllyFullDpsInBuild(afterCount, unmountedSpider, true);
    expect(afterFullDps.skills).toHaveLength(1);
    expect(afterFullDps.skills[0]!.includeInFullDps).toBe(true);
    expect(afterFullDps.skills[0]!.gems[0]!.count).toBe(20);

    const remount = ensureAllySkillGroupMounted(afterFullDps, unmountedSpider);
    expect(remount?.build.skills).toHaveLength(1);
    expect(remount?.groupId).toBe(mountedGroup.id);
    const single = updateAllyCountInBuild(afterFullDps, unmountedSpider, 1);
    expect(single.skills[0]?.gems[0]?.count).toBe(1);
    expect(updateAllyCountInBuild(single, unmountedSpider, 25).skills[0]?.gems[0]?.count).toBe(20);
  });

  it('parses bilingual Party Buff lines into importedPartyMods and clears cleanly', () => {
    const build = createEmptyBuild('poe2');
    const added = addPartyBuffLinesToBuild(
      build,
      '+30% to all Elemental Resistances\n20% increased Attack Speed',
    );
    expect(added.addedCount).toBeGreaterThanOrEqual(2);
    expect(added.build.config.importedPartyMods?.every((m) => m.source === 'Party')).toBe(true);

    const cleared = clearPartyBuffsInBuild(added.build);
    expect(cleared.config.importedPartyMods).toBeUndefined();
  });
});

describe('AlliesTab responsive single-ally vs multi-ally & trilingual DOM rendering (#62)', () => {
  it.each([
    ['zh-CN', '来自 阿拉卡力之牙 · 主手武器'],
    ['zh-TW', '來自 艾爾卡莉之牙 · 主手武器'],
  ] as const)('prefers the equipped unique over a worker-provided base name in %s', (locale, expected) => {
    const build = createEmptyBuild('poe1');
    const en = "Arakaali's Fang";
    build.items.fang = {
      id: 'fang', name: en, baseName: 'Fiend Dagger', baseNameZh: '兽血短匕',
      rarity: 'UNIQUE', quality: 0, slotType: 'Weapon 1', implicits: [], explicits: [],
    };
    build.equipped['Weapon 1'] = 'fang';
    const calc = createEmptyCalcOutput(build);
    calc.allies = [makeSampleAlly({ sourceKind: 'item', sourceLabel: { en, zh: '兽血短匕' }, slot: 'Weapon 1' })];
    Object.assign(mockStore, { locale, build, calc });
    const html = renderToStaticMarkup(createElement(AlliesTab));
    expect(html).toContain(expected);
    expect(html).not.toContain('兽血短匕');
    build.items.fang.nameZh = '自定义名称';
    build.items.fang.nameZhTw = '自訂名稱';
    expect(formatAllyOriginLabel(build, calc.allies[0]!, locale)).toBe(
      locale === 'zh-CN' ? '来自 自定义名称 · 主手武器' : '來自 自訂名稱 · 主手武器',
    );
  });

  it.each([['zh-CN', '阿拉卡力之牙'], ['zh-TW', '艾爾卡莉之牙']] as const)(
    'localizes an English-only item grant in %s',
    (locale, expected) => {
      const build = createEmptyBuild('poe1');
      const calc = createEmptyCalcOutput(build);
      const en = "Arakaali's Fang";
      calc.allies = [makeSampleAlly({ sourceKind: 'item', sourceLabel: { en, zh: en }, slot: 'Weapon 1' })];
      Object.assign(mockStore, { locale, build, calc });
      const html = renderToStaticMarkup(createElement(AlliesTab));
      expect(html).toContain(expected);
      expect(html).not.toContain('Arakaali');
    },
  );

  it('uses individual main and Full DPS flags for allies in the same group', () => {
    const build = createEmptyBuild('poe1');
    const calc = createEmptyCalcOutput(build);
    calc.allies = [
      makeSampleAlly({ id: 'g:a', groupId: 'g', gemInstanceId: 'a', totalDps: 3338, includeInFullDps: false }),
      makeSampleAlly({ id: 'g:b', groupId: 'g', gemInstanceId: 'b', totalDps: 5777, isMainSkill: true }),
    ];
    Object.assign(mockStore, { locale: 'en', build, calc });
    const html = renderToStaticMarkup(createElement(AlliesTab));
    expect(html).toMatch(/Full DPS Contrib: <strong[^>]*>5,777</);
    expect(html).toMatch(/Army DPS: <strong[^>]*>9,115</);
    expect(html).not.toMatch(/data-testid="ally-include-full-dps"[^>]*checked/);
    expect(html).toContain('Set Main Skill');
  });

  it('counts one bleed in the Full DPS contribution for Skeletons within and across groups', () => {
    const build = createEmptyBuild('poe1');
    build.level = 90;
    Object.assign(build.config, {
      enemyIsBoss: 'Pinnacle', enemyArmour: 0, enemyEvasion: 10143, enemyShocked: false, shockValue: 0,
    });
    const group = build.skills[0]!;
    group.includeInFullDps = true;
    group.mainActiveSkillIndex = 2;
    group.gems = ['poe1_raisezombie', 'poe1_supportchancetobleed', 'poe1_summonskeletons'].map(gemId =>
      ({ gemId, instanceId: gemId, level: 20, quality: 0, enabled: true }));
    const calc = calculateBuild(build);
    expect(calc.offence.fullDps).toBe(6431.05);
    Object.assign(mockStore, { locale: 'en', build, calc });
    const html = renderToStaticMarkup(createElement(AlliesTab));
    expect(html).toMatch(/Full DPS Contrib: <strong[^>]*>6,431</);
    expect(html).toContain(`each · ${calc.allies![0]!.activeCount} units`);

    build.skills.push({
      ...group, id: 'second', gems: group.gems.map(gem => ({ ...gem, instanceId: `second-${gem.gemId}` })),
    });
    mockStore.calc = calculateBuild(build);
    expect(mockStore.calc.offence.fullDps).toBe(12208.3);
    expect(renderToStaticMarkup(createElement(AlliesTab))).toMatch(/Full DPS Contrib: <strong[^>]*>12\.2k</);
  });

  it('excludes player damage when Spark shares a PoE 2 Full DPS group with Skeletal Warrior', () => {
    const build = createEmptyBuild('poe2');
    const group = build.skills[0]!;
    group.includeInFullDps = true;
    group.gems.push({ instanceId: 'warrior', gemId: 'poe2_skeletalwarrior', enabled: true, level: 14, quality: 0 });
    const calc = calculateBuild(build);
    const warrior = calc.offence.fullDpsBreakdown!.find(entry => entry.skillName.en === 'Skeletal Warrior')!;
    expect(calc.offence.fullDps).toBeGreaterThan(warrior.dps);
    Object.assign(mockStore, { locale: 'en', build, calc });
    const html = renderToStaticMarkup(createElement(AlliesTab));
    expect(html.match(/Full DPS Contrib: <strong[^>]*>([^<]+)</)?.[1]).toBe(formatAllyNumber(warrior.dps));
  });

  it('renders single-ally full-width layout without master list when allies.length === 1', () => {
    const build = createEmptyBuild('poe2');
    const calc = createEmptyCalcOutput(build);
    calc.allies = [makeSampleAlly()];
    mockStore.locale = 'zh-CN';
    mockStore.build = build;
    mockStore.calc = calc;

    const html = renderToStaticMarkup(createElement(AlliesTab));
    expect(html).toContain('data-testid="allies-tab"');
    expect(html).toContain('data-testid="allies-summary-bar"');
    expect(html).toContain('data-testid="allies-presence-toggle"');
    expect(html).toContain('data-testid="allies-party-buffs-btn"');
    expect(html).toContain('data-testid="ally-detail-card"');
    expect(html).toContain('data-testid="ally-count-input"');
    expect(html).toContain('data-testid="ally-use-max-btn"');
    expect(html).toContain('data-testid="ally-include-full-dps"');
    expect(html).toContain('data-testid="ally-set-main-skill"');
    expect(html).toContain('data-testid="ally-monster-picker-btn"');
    expect(html).toContain('data-testid="ally-linked-gems"');
    expect(html).not.toContain('data-testid="allies-master-list"');
  });

  it('renders 2-column master-detail layout with selectable list when allies.length >= 2', () => {
    const build = createEmptyBuild('poe2');
    const calc = createEmptyCalcOutput(build);
    const ally1 = makeSampleAlly({ id: 'sg_1:g_1' });
    const ally2 = makeSampleAlly({
      id: 'sg_2:g_2',
      groupId: 'sg_2',
      gemInstanceId: 'g_2',
      gemId: 'poe2_summonspectre',
      name: { en: 'Bind Spectre', zh: '束缚灵体', zhTw: '束縛幽魂' },
      kind: 'spectre',
      sourceKind: 'item',
      sourceLabel: { en: 'Rattling Sceptre', zh: '响骨短杖', zhTw: '響骨權杖' },
      slot: 'Weapon 1',
      activeCount: 3,
      maxCount: 3,
      totalDps: 42000,
      perUnitDps: 14000,
    });
    calc.allies = [ally1, ally2];
    mockStore.locale = 'zh-CN';
    mockStore.build = build;
    mockStore.calc = calc;

    const html = renderToStaticMarkup(createElement(AlliesTab));
    expect(html).toContain('data-testid="allies-master-list"');
    expect(html).toContain('data-testid="ally-item-sg_1:g_1"');
    expect(html).toContain('data-testid="ally-item-sg_2:g_2"');
    expect(html).toContain('data-testid="ally-detail-card"');
    expect(html).toContain('响骨短杖');
  });

  it.each([
    ['en', 'Allies', 'Active Allies', 'Offence Breakdown', 'Defence &amp; Survivability', 'Party Buffs'],
    ['zh-CN', '友军', '友军编队', '进攻明细', '防御与生存明细', '队友增益 / 队伍成员'],
    ['zh-TW', '友軍', '友軍編隊', '進攻明細', '防禦與生存明細', '隊友增益／隊伍成員'],
  ] as const)(
    'renders cleanly in %s with zero [Key|Display] markup and zero untranslated English labels in CJK locales',
    (locale, navLabel, armyHeading, offenceHeading, defenceHeading, partyBtn) => {
      expect(t(locale, 'nav.allies')).toBe(navLabel);
      const build = createEmptyBuild('poe2');
      const calc = createEmptyCalcOutput(build);
      calc.allies = [makeSampleAlly()];
      calc.allyPresence = {
        allyInPresence: true,
        effectiveNearbyAllies: 1,
        isAutoDefault: true,
        autoDetectedAllyCount: 1,
        autoSources: [{ en: 'Tame Beast', zh: '驯服野兽', zhTw: '馴服野獸' }],
        hasCompanion: true,
        companionInPresence: true,
        isCompanionAutoDefault: true,
      };
      mockStore.locale = locale;
      mockStore.build = build;
      mockStore.calc = calc;

      const html = renderToStaticMarkup(createElement(AlliesTab));
      expect(html).toContain(armyHeading);
      expect(html).toContain(offenceHeading);
      expect(html).toContain(defenceHeading);
      expect(html).toContain(partyBtn);
      // Never leak raw PoE 2 [Key|Display] markup into rendered HTML
      expect(html).not.toMatch(/\[[^\]|]+\|[^\]]+\]/);
      if (locale !== 'en') {
        expect(html).not.toContain('Active Allies');
        expect(html).not.toContain('Offence Breakdown');
        expect(html).not.toContain('Defence &amp; Survivability');
        expect(html).not.toContain('Include in Full DPS');
        expect(html).not.toContain('Party Buffs');
        expect(html).not.toContain('Use Max');
        expect(html).not.toContain('Select Beast');
      }
    },
  );

  it('renders identical included-allies Full DPS contribution when a player skill is also included alongside Bleed, Ignite, or Cull summons', () => {
    const read = (file: string) =>
      JSON.parse(readFileSync(new URL(`../../public/data/${file}.json`, import.meta.url), 'utf8'));
    registerTreeData(hydrateCompactTree(read('poe1-tree-3_30')));

    const makeMixed = (supportId: string | undefined, sparkIncluded: boolean, cull = false): Build => {
      const b = createEmptyBuild('poe1');
      b.level = 90;
      b.tree.treeVersion = '3_30';
      b.config.enemyLevel = 90;
      if (cull) {
        b.config.importedPartyMods = [
          {
            name: 'CullPercent',
            type: 'MAX',
            value: 10,
            flags: 0,
            keywordFlags: 0,
            source: 'Party (Aura): Culling',
          },
        ];
      }
      b.mainSkillGroupId = 'g_skel';
      b.skills = [
        {
          id: 'g_skel',
          label: 'Skeletons',
          enabled: true,
          includeInFullDps: true,
          gems: [
            { instanceId: 'sk', gemId: 'poe1_summonskeletons', level: 20, quality: 0, enabled: true, count: 2 },
            ...(supportId ? [{ instanceId: 's1', gemId: supportId, level: 20, quality: 0, enabled: true }] : []),
          ],
        },
        {
          id: 'g_zom',
          label: 'Zombies',
          enabled: true,
          includeInFullDps: true,
          gems: [
            { instanceId: 'zm', gemId: 'poe1_raisezombie', level: 20, quality: 0, enabled: true, count: 2 },
            ...(supportId ? [{ instanceId: 's2', gemId: supportId, level: 20, quality: 0, enabled: true }] : []),
          ],
        },
        {
          id: 'g_spark',
          label: 'Spark',
          enabled: true,
          includeInFullDps: sparkIncluded,
          gems: [{ instanceId: 'sp', gemId: 'poe1_spark', level: 1, quality: 0, enabled: true }],
        },
      ];
      return b;
    };

    for (const [supportId, cull] of [
      ['poe1_supportchancetobleed', false],
      ['poe1_supportaddedfiredamage', false],
      ['poe1_supportchancetobleed', true],
    ] as const) {
      const onlyBuild = makeMixed(supportId, false, cull);
      const onlyCalc = calculateBuild(onlyBuild);
      const mixedBuild = makeMixed(supportId, true, cull);
      const mixedCalc = calculateBuild(mixedBuild);

      expect(mixedCalc.alliesFullDps).toBe(onlyCalc.offence.fullDps);

      mockStore.locale = 'en';
      mockStore.build = mixedBuild;
      mockStore.calc = mixedCalc;
      const html = renderToStaticMarkup(createElement(AlliesTab));
      const expectedFormatted = formatAllyNumber(onlyCalc.offence.fullDps!);
      const overstatedSumFormatted = formatAllyNumber(
        (mixedCalc.allies ?? []).reduce((s, a) => s + a.totalDps, 0),
      );
      expect(html).toContain(expectedFormatted);
      expect(html).not.toContain(overstatedSumFormatted);
    }

    // Three summons + 10% party Cull rounding boundary + included Spark
    const makeCullBoundary = (sparkIncluded: boolean): Build => {
      const b = createEmptyBuild('poe1');
      b.level = 90;
      b.tree.treeVersion = '3_30';
      b.config.enemyLevel = 90;
      b.config.importedPartyMods = [
        {
          name: 'CullPercent',
          type: 'MAX',
          value: 10,
          flags: 0,
          keywordFlags: 0,
          source: 'Party (Aura): Culling',
        },
      ];
      b.mainSkillGroupId = 'g_skel';
      b.skills = [
        {
          id: 'g_skel',
          label: 'Skeletons',
          enabled: true,
          includeInFullDps: true,
          gems: [{ instanceId: 'sk', gemId: 'poe1_summonskeletons', level: 20, quality: 0, enabled: true, count: 2 }],
        },
        {
          id: 'g_zom',
          label: 'Zombies',
          enabled: true,
          includeInFullDps: true,
          gems: [{ instanceId: 'zm', gemId: 'poe1_raisezombie', level: 19, quality: 0, enabled: true, count: 2 }],
        },
        {
          id: 'g_golem',
          label: 'Stone Golem',
          enabled: true,
          includeInFullDps: true,
          gems: [{ instanceId: 'go', gemId: 'poe1_summonstonegolem', level: 14, quality: 0, enabled: true, count: 1 }],
        },
        {
          id: 'g_spark',
          label: 'Spark',
          enabled: true,
          includeInFullDps: sparkIncluded,
          gems: [{ instanceId: 'sp', gemId: 'poe1_spark', level: 1, quality: 0, enabled: true }],
        },
      ];
      return b;
    };

    const onlyCull = calculateBuild(makeCullBoundary(false));
    const mixedCull = calculateBuild(makeCullBoundary(true));
    expect(mixedCull.alliesFullDps).toBe(onlyCull.offence.fullDps);

    mockStore.locale = 'en';
    mockStore.build = makeCullBoundary(true);
    mockStore.calc = mixedCull;
    const cullHtml = renderToStaticMarkup(createElement(AlliesTab));
    expect(cullHtml).toContain(formatAllyNumber(onlyCull.offence.fullDps!));
  });

  it('distinguishes Beast Companion, Ascendancy Companion (Summon Squire), and non-beast Companion badges across locales', () => {
    expect(formatAllyKindLabel('companion', 'zh-CN', { monsterPickerKind: 'beast', sourceKind: 'gem' })).toBe('野兽伙伴');
    expect(formatAllyKindLabel('companion', 'zh-TW', { monsterPickerKind: 'beast', sourceKind: 'gem' })).toBe('野獸夥伴');
    expect(formatAllyKindLabel('companion', 'en', { monsterPickerKind: 'beast', sourceKind: 'gem' })).toBe('Beast Companion');

    expect(formatAllyKindLabel('companion', 'zh-CN', { sourceKind: 'ascendancy' })).toBe('升华伙伴');
    expect(formatAllyKindLabel('companion', 'zh-TW', { sourceKind: 'ascendancy' })).toBe('昇華夥伴');
    expect(formatAllyKindLabel('companion', 'en', { sourceKind: 'ascendancy' })).toBe('Ascendancy Companion');

    expect(formatAllyKindLabel('companion', 'zh-CN', { sourceKind: 'gem' })).toBe('伙伴');
    expect(formatAllyKindLabel('companion', 'zh-TW', { sourceKind: 'gem' })).toBe('夥伴');
    expect(formatAllyKindLabel('companion', 'en', { sourceKind: 'gem' })).toBe('Companion');

    const knightBuild = createEmptyBuild('poe2');
    knightBuild.classId = 'Duelist';
    knightBuild.ascendancyId = 'Knight';
    knightBuild.tree.treeVersion = '1_0';
    knightBuild.tree.allocatedNodeIds = [52006];
    knightBuild.skills = [
      {
        id: 'wg_squire',
        label: 'Summon Squire',
        enabled: true,
        gems: [{ instanceId: 'g_squire', gemId: 'poe2_summonsquire', level: 19, quality: 0, enabled: true }],
      },
    ];
    const knightCalc = calculateBuild(knightBuild);
    mockStore.locale = 'zh-CN';
    mockStore.build = knightBuild;
    mockStore.calc = knightCalc;
    const html = renderToStaticMarkup(createElement(AlliesTab));
    expect(html).toContain('召唤侍从');
    expect(html).toContain('升华伙伴');
    expect(html).toContain('来自升华 · 尊崇导师');
    expect(html).toContain('ally-squire-gear-bar');
    expect(html).not.toContain('野兽伙伴');
  });
});

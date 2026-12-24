import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Build, CalcAllySummary, CalcOutput, Locale } from '@webpob/core';
import { createEmptyBuild } from '@webpob/data';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import {
  addPartyBuffLinesToBuild,
  clearPartyBuffsInBuild,
  ensureAllySkillGroupMounted,
  hasAlliesWorkspace,
  resetAllyInPresenceToAutoInBuild,
  resolveAllyPresenceUiState,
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
    ['en', 'Active Allies', 'Offence Breakdown', 'Defence &amp; Survivability', 'Party Buffs'],
    ['zh-CN', '友方编队', '进攻明细', '防御与生存明细', '队友增益 / 队伍成员'],
    ['zh-TW', '友方編隊', '進攻明細', '防禦與生存明細', '隊友增益／隊伍成員'],
  ] as const)(
    'renders cleanly in %s with zero [Key|Display] markup and zero untranslated English labels in CJK locales',
    (locale, armyHeading, offenceHeading, defenceHeading, partyBtn) => {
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
});

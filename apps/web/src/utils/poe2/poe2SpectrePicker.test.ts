import { createElement } from 'react';
import { analyzeSkillGroupSupportStatus } from '../skillSupportCompatibility';
import { getGemsForGame, registerGemsData } from '@webpob/data';
import fs from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { GemDefinition } from '@webpob/core';
import {
  clearOfficialPoe2SpectresForTest,
  createEmptyBuild,
  getSpectreCompanionCatalog,
  registerPoe2SpectresData,
  type Poe2SpectresPayload,
  type SpectreCompanionEntry,
} from '@webpob/data';
import {
  applySpectreOrCompanionSelection,
  applySpectreOrCompanionSkillSelection,
  getSpectreSelectorKind,
  resolveSelectedSpectreOrCompanion,
} from '../skillsDpsAndSpectre';
import {
  localizePoe2MonsterCategory,
  localizePoe2SpawnLocations,
  localizePoe2SpectreSkillName,
  resolveDisplayedPoe2SpectreSkillIndex,
  searchPoe2SpectreCatalog,
} from './poe2SpectrePicker';
import { Poe2SpectrePickerModal } from '../../components/poe2/Poe2SpectrePickerModal';

function makeGemDef(id: string, game: 'poe1' | 'poe2', category: 'active' | 'support' = 'active'): GemDefinition {
  return {
    id,
    game,
    name: { en: id, zh: id },
    category,
    color: 'blue',
    tags: [],
    stats: [],
    modFlags: 0,
    keywordFlags: 0,
  };
}

const SYNTHETIC_POE2_PAYLOAD: Poe2SpectresPayload = {
  game: 'poe2',
  version: '0.5.0-test',
  count: 7,
  skills: {
    MeleeAtAnimationSpeed: {
      id: 'MeleeAtAnimationSpeed',
      name: 'Default Attack',
      nameZh: '默认攻击',
      nameZhTw: '預設攻擊',
      castTime: 1.0,
      isAttack: true,
      isMelee: true,
      skillTypes: ['Attack', 'Melee', 'Damage'],
      modFlags: 1,
      keywordFlags: 1,
    },
    VaalOilGrenade: {
      id: 'VaalOilGrenade',
      name: 'Explosive Oil Grenade',
      nameZh: '爆炸油弹',
      nameZhTw: '爆炸油彈',
      castTime: 1.3,
      isAttack: true,
      isProjectile: true,
      isArea: true,
      skillTypes: ['Attack', 'Projectile', 'Area', 'Fire', 'Damage'],
      modFlags: 1,
      keywordFlags: 1,
    },
    FrostBoltBarrage: {
      id: 'FrostBoltBarrage',
      name: 'Glacial Shard Barrage',
      nameZh: '冰川碎片齐射',
      nameZhTw: '冰川碎片齊射',
      castTime: 1.1,
      isSpell: true,
      isProjectile: true,
      spellElement: 'Cold',
      skillTypes: ['Spell', 'Projectile', 'Cold', 'Damage'],
      modFlags: 2,
      keywordFlags: 2,
    },
    HastePresenceAura: {
      id: 'HastePresenceAura',
      name: 'Haste Presence',
      nameZh: '迅捷光环',
      nameZhTw: '迅捷光環',
      castTime: 1.0,
      isAura: true,
      isSpell: true,
      skillTypes: ['Spell', 'Aura'],
      modFlags: 2,
      keywordFlags: 2,
    },
    VoidNovaSpell: {
      id: 'VoidNovaSpell',
      name: 'Abyssal Nova',
      nameZh: '深渊新星',
      nameZhTw: '深淵新星',
      castTime: 1.4,
      isSpell: true,
      isArea: true,
      spellElement: 'Chaos',
      skillTypes: ['Spell', 'Area', 'Chaos', 'Damage'],
      modFlags: 2,
      keywordFlags: 2,
    },
  },
  monsters: [
    {
      id: 'Metadata/Monsters/Test/RegularUndead',
      en: 'Ash Skeleton',
      zh: '灰烬骷髅',
      zhTw: '灰燼骷髏',
      cat: 'Undead',
      sRes: 40,
      cRes: 25.5,
      life: 1.4,
      dmg: 1.2,
      atkTime: 1.5,
      crit: 5,
      res: [0, 0, 0, 20],
      skills: ['MeleeAtAnimationSpeed'],
      locs: ['Cemetery of the Eternals'],
      locsZh: ['永恒公墓'],
      locsZhTw: ['永恆公墓'],
    },
    {
      id: 'Metadata/Monsters/Test/VaalGuardOil',
      en: 'Vaal Guard',
      zh: '瓦尔守卫',
      zhTw: '瓦爾守衛',
      cat: 'Humanoid',
      sRes: 50,
      cRes: 30,
      recS: true,
      life: 1.8,
      dmg: 2.1,
      atkTime: 1.35,
      crit: 6,
      res: [75, 0, 0, 0],
      skills: ['MeleeAtAnimationSpeed', 'VaalOilGrenade'],
      locs: ['Utzaal', 'Aggorat'],
      locsZh: ['乌扎尔', '阿戈拉特'],
      locsZhTw: ['烏扎爾', '阿戈拉特'],
    },
    {
      id: 'Metadata/Monsters/Test/VaalGuardCaptain',
      en: 'Vaal Guard Captain',
      zh: '瓦尔守卫队长',
      zhTw: '瓦爾守衛隊長',
      cat: 'Humanoid',
      sRes: 70,
      cRes: 38,
      life: 2.3,
      dmg: 2.5,
      atkTime: 1.4,
      crit: 7,
      res: [75, 30, 0, 0],
      skills: ['VaalOilGrenade'],
      locs: ['Aggorat'],
      locsZh: ['阿戈拉特'],
      locsZhTw: ['阿戈拉特'],
    },
    {
      id: 'Metadata/Monsters/Test/EliteVaalGuard',
      en: 'Ancient Vaal Guard',
      zh: '远古瓦尔守卫',
      zhTw: '遠古瓦爾守衛',
      cat: 'Construct',
      sRes: 85,
      cRes: 42,
      life: 3.1,
      dmg: 1.9,
      atkTime: 1.6,
      crit: 5,
      res: [40, 40, 40, 0],
      skills: ['MeleeAtAnimationSpeed'],
      locs: ['The Molten Vault'],
      locsZh: ['熔岩宝库'],
      locsZhTw: ['熔岩寶庫'],
    },
    {
      id: 'Metadata/Monsters/Test/RhoaHaste',
      en: 'Bramble Rhoa',
      zh: '荆棘恐喙鸟',
      zhTw: '荊棘恐喙鳥',
      cat: 'Beast',
      sRes: 60,
      cRes: 34.2,
      recB: true,
      life: 2.0,
      dmg: 1.7,
      atkTime: 1.2,
      crit: 8,
      res: [20, 20, 20, 0],
      cResists: [40, 40, 40, 20],
      skills: ['MeleeAtAnimationSpeed', 'HastePresenceAura'],
      locs: ['Hunting Grounds', 'Ogham Farmlands'],
      locsZh: ['狩猎场', '奥格姆农田'],
      locsZhTw: ['狩獵場', '奧格姆農田'],
      role: 'aura',
      grantsPlayerBuff: true,
    },
    {
      id: 'Metadata/Monsters/Test/FrostSpider',
      en: 'Glacial Fang Beast',
      zh: '寒冰毒牙兽',
      zhTw: '寒冰毒牙獸',
      cat: 'Beast',
      sRes: 45,
      cRes: 27.5,
      life: 2.9,
      dmg: 3.4,
      atkTime: 1.1,
      crit: 12,
      res: [0, 75, 0, 0],
      skills: ['FrostBoltBarrage'],
      locs: ['Clearfell', 'Grelwood'],
      locsZh: ['清林', '格雷尔林地'],
      locsZhTw: ['清林', '格雷爾林地'],
    },
    {
      id: 'Metadata/Monsters/Test/AbyssDemon',
      en: 'Abyssal Fiend',
      zh: '深渊魔物',
      zhTw: '深淵魔物',
      cat: 'Demon',
      sRes: 95,
      cRes: 48,
      recS: true,
      life: 4.2,
      dmg: 4.0,
      atkTime: 1.5,
      crit: 10,
      res: [30, 30, 30, 50],
      skills: ['VoidNovaSpell'],
      locs: ['Dreadnought'],
      locsZh: ['无畏号'],
      locsZhTw: ['無畏號'],
    },
  ],
};

afterEach(() => {
  clearOfficialPoe2SpectresForTest();
});

describe('PoE 2 Spectre & Companion Picker Utils', () => {
  it('detects selector kinds for PoE 1 & PoE 2 spectre and companion gems including poe2_bindspectre', () => {
    expect(getSpectreSelectorKind(makeGemDef('poe2_summonspectre', 'poe2'))).toBe('poe2-spectre');
    expect(getSpectreSelectorKind(makeGemDef('poe2_bindspectre', 'poe2'))).toBe('poe2-spectre');
    expect(getSpectreSelectorKind(makeGemDef('poe2_tamebeast', 'poe2'))).toBe('poe2-companion');
    expect(getSpectreSelectorKind(makeGemDef('poe2_summonbeast', 'poe2'))).toBe('poe2-companion');
    expect(getSpectreSelectorKind(makeGemDef('poe1_raisespectre', 'poe1'))).toBe('poe1-spectre');
    expect(getSpectreSelectorKind(makeGemDef('poe2_spark', 'poe2'))).toBeNull();
    expect(getSpectreSelectorKind(makeGemDef('poe2_bindspectre', 'poe2', 'support'))).toBeNull();
  });

  it('sets nameSpec for poe2_bindspectre and poe2_tamebeast and resets skillMinionSkill on monster change or clear', () => {
    registerPoe2SpectresData(SYNTHETIC_POE2_PAYLOAD);

    let build = createEmptyBuild('poe2');
    build.skills = [
      {
        id: 'sg_1',
        label: 'Bind Spectre',
        enabled: true,
        gems: [
          {
            instanceId: 'g_bind',
            gemId: 'poe2_bindspectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/Test/VaalGuardOil',
            skillMinionSkill: 2,
          },
          {
            instanceId: 'g_tame',
            gemId: 'poe2_tamebeast',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinionSkill: 2,
          },
        ],
      },
    ];

    // Re-selecting the exact same monster keeps skillMinionSkill and populates nameSpec
    build = applySpectreOrCompanionSelection(
      build,
      'sg_1',
      'g_bind',
      'Metadata/Monsters/Test/VaalGuardOil',
    );
    expect(build.skills[0]!.gems[0]!.nameSpec).toBe('Spectre: Vaal Guard');
    expect(build.skills[0]!.gems[0]!.skillMinionSkill).toBe(2);

    // Switching to a different monster resets skillMinionSkill to undefined
    build = applySpectreOrCompanionSelection(
      build,
      'sg_1',
      'g_bind',
      'Metadata/Monsters/Test/AbyssDemon',
    );
    expect(build.skills[0]!.gems[0]!.skillMinion).toBe('Metadata/Monsters/Test/AbyssDemon');
    expect(build.skills[0]!.gems[0]!.nameSpec).toBe('Spectre: Abyssal Fiend');
    expect(build.skills[0]!.gems[0]!.skillMinionSkill).toBeUndefined();

    // Selecting a companion on poe2_tamebeast sets Companion: nameSpec and resets stale skillMinionSkill
    build = applySpectreOrCompanionSelection(
      build,
      'sg_1',
      'g_tame',
      'Metadata/Monsters/Test/RhoaHaste',
    );
    expect(build.skills[0]!.gems[1]!.skillMinion).toBe('Metadata/Monsters/Test/RhoaHaste');
    expect(build.skills[0]!.gems[1]!.nameSpec).toBe('Companion: Bramble Rhoa');
    expect(build.skills[0]!.gems[1]!.skillMinionSkill).toBeUndefined();

    // Setting skillMinionSkill via helper updates only the target gem
    build = applySpectreOrCompanionSkillSelection(build, 'sg_1', 'g_tame', 2);
    expect(build.skills[0]!.gems[1]!.skillMinionSkill).toBe(2);
    expect(build.skills[0]!.gems[0]!.skillMinionSkill).toBeUndefined();

    // Clearing the monster also clears skillMinionSkill and Spectre:/Companion: nameSpec
    build = applySpectreOrCompanionSelection(build, 'sg_1', 'g_tame', null);
    expect(build.skills[0]!.gems[1]!.skillMinion).toBeUndefined();
    expect(build.skills[0]!.gems[1]!.skillMinionSkill).toBeUndefined();
    expect(build.skills[0]!.gems[1]!.nameSpec).toBeUndefined();

    // Non-positive skill index clears skillMinionSkill
    build = applySpectreOrCompanionSkillSelection(build, 'sg_1', 'g_bind', 3);
    expect(build.skills[0]!.gems[0]!.skillMinionSkill).toBe(3);
    build = applySpectreOrCompanionSkillSelection(build, 'sg_1', 'g_bind', 0);
    expect(build.skills[0]!.gems[0]!.skillMinionSkill).toBeUndefined();
  });

  it('filters poe2-companion strictly to Beasts and poe2-spectre across all categories, roles, and recommended scopes', () => {
    registerPoe2SpectresData(SYNTHETIC_POE2_PAYLOAD);
    const syntheticCatalog = getSpectreCompanionCatalog('poe2').filter((e) =>
      e.id.startsWith('Metadata/Monsters/Test/'),
    );

    const companionAll = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-companion',
      catalog: syntheticCatalog,
    });
    expect(companionAll.totalEligible).toBe(2);
    expect(companionAll.recommendedCount).toBe(1);
    expect(companionAll.items.every((e) => e.monsterCategory === 'Beast')).toBe(true);
    // Recommended Beast is pinned first when query is empty
    expect(companionAll.items[0]?.id).toBe('Metadata/Monsters/Test/RhoaHaste');

    const companionRec = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-companion',
      scope: 'recommended',
      catalog: syntheticCatalog,
    });
    expect(companionRec.items.map((e) => e.id)).toEqual(['Metadata/Monsters/Test/RhoaHaste']);

    const spectreAll = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-spectre',
      catalog: syntheticCatalog,
    });
    expect(spectreAll.totalEligible).toBe(7);
    expect(spectreAll.recommendedCount).toBe(2);
    // Recommended Spectres pinned before non-recommended ones
    expect(spectreAll.items.slice(0, 2).every((e) => e.recommendedSpectre)).toBe(true);

    const spectreRec = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-spectre',
      scope: 'recommended',
      catalog: syntheticCatalog,
    });
    expect(spectreRec.items.map((e) => e.id)).toEqual([
      'Metadata/Monsters/Test/VaalGuardOil',
      'Metadata/Monsters/Test/AbyssDemon',
    ]);

    const undeadOnly = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-spectre',
      category: 'Undead',
      catalog: syntheticCatalog,
    });
    expect(undeadOnly.items.map((e) => e.id)).toEqual(['Metadata/Monsters/Test/RegularUndead']);

    const auraOnly = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-spectre',
      role: 'aura',
      catalog: syntheticCatalog,
    });
    expect(auraOnly.items.map((e) => e.id)).toEqual(['Metadata/Monsters/Test/RhoaHaste']);

    const spellOnly = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-spectre',
      role: 'spell',
      catalog: syntheticCatalog,
    });
    expect(spellOnly.items.map((e) => e.id)).toEqual([
      'Metadata/Monsters/Test/AbyssDemon',
      'Metadata/Monsters/Test/FrostSpider',
    ]);

    const attackOnly = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-spectre',
      role: 'attack',
      catalog: syntheticCatalog,
    });
    expect(attackOnly.items.every((e) => !e.isSpell)).toBe(true);
  });

  it('scores trilingual queries (EN / ZH-CN / ZH-TW / spawn locations / skills) with exact > prefix > substring > skill/location', () => {
    registerPoe2SpectresData(SYNTHETIC_POE2_PAYLOAD);
    const syntheticCatalog = getSpectreCompanionCatalog('poe2').filter((e) =>
      e.id.startsWith('Metadata/Monsters/Test/'),
    );

    // EN exact > prefix > substring
    const enOrder = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-spectre',
      query: 'Vaal Guard',
      locale: 'en',
      catalog: syntheticCatalog,
    });
    expect(enOrder.items.map((e) => e.id)).toEqual([
      'Metadata/Monsters/Test/VaalGuardOil', // exact: "Vaal Guard"
      'Metadata/Monsters/Test/VaalGuardCaptain', // prefix: "Vaal Guard Captain"
      'Metadata/Monsters/Test/EliteVaalGuard', // substring: "Ancient Vaal Guard"
    ]);

    // Cross-script ZH-TW query matching ZH-CN entries cleanly with exact > prefix > substring
    const zhTwOrder = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-spectre',
      query: '瓦爾守衛',
      locale: 'zh-TW',
      catalog: syntheticCatalog,
    });
    expect(zhTwOrder.items.map((e) => e.id)).toEqual([
      'Metadata/Monsters/Test/VaalGuardOil',
      'Metadata/Monsters/Test/VaalGuardCaptain',
      'Metadata/Monsters/Test/EliteVaalGuard',
    ]);

    // Spawn location search (EN, ZH-CN, and cross-script ZH-TW)
    expect(
      searchPoe2SpectreCatalog({
        selectorKind: 'poe2-spectre',
        query: '熔岩寶庫',
        locale: 'zh-CN',
        catalog: syntheticCatalog,
      }).items.map((e) => e.id),
    ).toEqual(['Metadata/Monsters/Test/EliteVaalGuard']);

    expect(
      searchPoe2SpectreCatalog({
        selectorKind: 'poe2-companion',
        query: 'Hunting Grounds',
        locale: 'en',
        catalog: syntheticCatalog,
      }).items.map((e) => e.id),
    ).toEqual(['Metadata/Monsters/Test/RhoaHaste']);

    // Skill name search (EN & ZH-CN / ZH-TW)
    expect(
      searchPoe2SpectreCatalog({
        selectorKind: 'poe2-spectre',
        query: '冰川碎片齊射',
        locale: 'zh-TW',
        catalog: syntheticCatalog,
      }).items.map((e) => e.id),
    ).toEqual(['Metadata/Monsters/Test/FrostSpider']);

    expect(
      searchPoe2SpectreCatalog({
        selectorKind: 'poe2-spectre',
        query: 'Abyssal Nova',
        locale: 'en',
        catalog: syntheticCatalog,
      }).items.map((e) => e.id),
    ).toEqual(['Metadata/Monsters/Test/AbyssDemon']);
  });

  it('sorts by spirit-asc, spirit-desc, damage-desc, and life-desc accurately', () => {
    registerPoe2SpectresData(SYNTHETIC_POE2_PAYLOAD);
    const syntheticCatalog = getSpectreCompanionCatalog('poe2').filter((e) =>
      e.id.startsWith('Metadata/Monsters/Test/'),
    );

    const spiritAsc = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-spectre',
      sort: 'spirit-asc',
      catalog: syntheticCatalog,
    }).items;
    expect(spiritAsc.map((e) => e.poe2SpectreSpirit)).toEqual([40, 45, 50, 60, 70, 85, 95]);

    const spiritDesc = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-spectre',
      sort: 'spirit-desc',
      catalog: syntheticCatalog,
    }).items;
    expect(spiritDesc.map((e) => e.poe2SpectreSpirit)).toEqual([95, 85, 70, 60, 50, 45, 40]);

    const compSpiritAsc = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-companion',
      sort: 'spirit-asc',
      catalog: syntheticCatalog,
    }).items;
    expect(compSpiritAsc.map((e) => e.poe2CompanionSpiritPct)).toEqual([27.5, 34.2]);

    const damageDesc = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-spectre',
      sort: 'damage-desc',
      catalog: syntheticCatalog,
    }).items;
    expect(damageDesc[0]?.id).toBe('Metadata/Monsters/Test/AbyssDemon');
    expect(damageDesc[1]?.id).toBe('Metadata/Monsters/Test/FrostSpider');

    const lifeDesc = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-spectre',
      sort: 'life-desc',
      catalog: syntheticCatalog,
    }).items;
    expect(lifeDesc[0]?.id).toBe('Metadata/Monsters/Test/AbyssDemon');
    expect(lifeDesc[1]?.id).toBe('Metadata/Monsters/Test/EliteVaalGuard');
  });

  it('localizes monster categories, skill names, and spawn locations trilingually', () => {
    registerPoe2SpectresData(SYNTHETIC_POE2_PAYLOAD);
    const vaal = getSpectreCompanionCatalog('poe2').find(
      (e) => e.id === 'Metadata/Monsters/Test/VaalGuardOil',
    )!;

    expect(localizePoe2MonsterCategory('Beast', 'zh-CN')).toBe('野兽');
    expect(localizePoe2MonsterCategory('Beast', 'zh-TW')).toBe('野獸');
    expect(localizePoe2MonsterCategory('Construct', 'en')).toBe('Construct');

    const grenadeSkill = vaal.skills![1]!;
    expect(localizePoe2SpectreSkillName(grenadeSkill, 'zh-CN')).toBe('爆炸油弹');
    expect(localizePoe2SpectreSkillName(grenadeSkill, 'zh-TW')).toBe('爆炸油彈');
    expect(localizePoe2SpectreSkillName(grenadeSkill, 'en')).toBe('Explosive Oil Grenade');

    expect(localizePoe2SpawnLocations(vaal, 'zh-CN')).toEqual(['乌扎尔', '阿戈拉特']);
    expect(localizePoe2SpawnLocations(vaal, 'zh-TW')).toEqual(['烏扎爾', '阿戈拉特']);
    expect(localizePoe2SpawnLocations(vaal, 'en')).toEqual(['Utzaal', 'Aggorat']);
  });

  it('resolves and clears WeGame/TW companion nameSpec prefixes (伙伴/夥伴/伴侶) cleanly (H5)', () => {
    registerPoe2SpectresData(SYNTHETIC_POE2_PAYLOAD);

    // 1. WeGame imported gem with skillMinion + `伙伴：凶牙野猪` clears both skillMinion and nameSpec
    let wegameBuild = createEmptyBuild('poe2');
    wegameBuild.skills = [
      {
        id: 'sg_wegame',
        label: 'Companion',
        enabled: true,
        gems: [
          {
            instanceId: 'g_wegame',
            gemId: 'poe2_tamebeast',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/BloodFeverKarui/BloodFeverBoar',
            nameSpec: '伙伴：凶牙野猪',
          },
        ],
      },
    ];
    wegameBuild = applySpectreOrCompanionSelection(wegameBuild, 'sg_wegame', 'g_wegame', null);
    expect(wegameBuild.skills[0]!.gems[0]!.skillMinion).toBeUndefined();
    expect(wegameBuild.skills[0]!.gems[0]!.nameSpec).toBeUndefined();

    // 2. nameSpec-only resolution & clearing across 伙伴 / 夥伴 / 伴侶 prefixes
    for (const prefixSpec of [
      '伙伴：荆棘恐喙鸟',
      '夥伴：荊棘恐喙鳥',
      '伴侶：荊棘恐喙鳥',
      '伙伴: Bramble Rhoa',
    ]) {
      let build = createEmptyBuild('poe2');
      build.skills = [
        {
          id: 'sg_comp',
          label: 'Companion',
          enabled: true,
          gems: [
            {
              instanceId: 'g_comp',
              gemId: 'poe2_tamebeast',
              level: 20,
              quality: 0,
              enabled: true,
              nameSpec: prefixSpec,
            },
          ],
        },
      ];

      // Resolves monster from localized nameSpec even without explicit skillMinion
      const resolved = resolveSelectedSpectreOrCompanion(build, build.skills[0]!.gems[0]!);
      expect(resolved.entry, `failed to resolve "${prefixSpec}"`).toBeDefined();

      // Clearing selection strips both skillMinion and localized nameSpec
      build = applySpectreOrCompanionSelection(build, 'sg_comp', 'g_comp', null);
      expect(build.skills[0]!.gems[0]!.skillMinion).toBeUndefined();
      expect(build.skills[0]!.gems[0]!.nameSpec).toBeUndefined();
    }
  });

  it('scopes skillMinionSkill reset strictly to PoE 2 so PoE 1 selection behavior stays unchanged (L4)', () => {
    let poe1Build = createEmptyBuild('poe1');
    poe1Build.skills = [
      {
        id: 'sg_rs',
        label: 'Raise Spectre',
        enabled: true,
        gems: [
          {
            instanceId: 'g_rs',
            gemId: 'poe1_raisespectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/LeagueCrucible/Cold/Pyromaniac',
            skillMinionSkill: 2,
          },
        ],
      },
    ];

    // Switching PoE 1 spectre preserves existing skillMinionSkill
    poe1Build = applySpectreOrCompanionSelection(
      poe1Build,
      'sg_rs',
      'g_rs',
      'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/TigerHigh',
    );
    expect(poe1Build.skills[0]!.gems[0]!.skillMinion).toBe(
      'Metadata/Monsters/LeagueAzmeri/SpecialCorpses/TigerHigh',
    );
    expect(poe1Build.skills[0]!.gems[0]!.skillMinionSkill).toBe(2);

    // Clearing PoE 1 spectre also preserves existing skillMinionSkill
    poe1Build = applySpectreOrCompanionSelection(poe1Build, 'sg_rs', 'g_rs', null);
    expect(poe1Build.skills[0]!.gems[0]!.skillMinion).toBeUndefined();
    expect(poe1Build.skills[0]!.gems[0]!.skillMinionSkill).toBe(2);
  });

  it('excludes non-Beast and untagged entries strictly in poe2-companion mode (M2)', () => {
    const mixedCatalog: SpectreCompanionEntry[] = [
      {
        id: 'Metadata/Monsters/Test/TaggedBeast',
        game: 'poe2',
        name: { en: 'Tagged Beast', zh: '标记野兽', zhTw: '標記野獸' },
        role: 'damage',
        summary: { en: 'Beast', zh: '野兽', zhTw: '野獸' },
        searchKeywords: [],
        monsterCategory: 'Beast',
        damageMult: 1.5,
        attackTime: 1.2,
        lifeMult: 1.5,
        critChance: 5,
        poe2SpectreSpirit: 50,
        poe2CompanionSpiritPct: 30,
        minionSkillTypes: [],
        modFlags: 0,
        keywordFlags: 0,
      },
      {
        id: 'Metadata/Monsters/Test/HumanoidWithCompanionPct',
        game: 'poe2',
        name: { en: 'Vaal Guard', zh: '瓦尔守卫', zhTw: '瓦爾守衛' },
        role: 'damage',
        summary: { en: 'Humanoid', zh: '人形', zhTw: '人形' },
        searchKeywords: [],
        monsterCategory: 'Humanoid',
        damageMult: 1.65,
        attackTime: 1.35,
        lifeMult: 1.5,
        critChance: 6,
        poe2SpectreSpirit: 50,
        poe2CompanionSpiritPct: 30,
        minionSkillTypes: [],
        modFlags: 0,
        keywordFlags: 0,
      },
      {
        id: 'Metadata/Monsters/Test/UntaggedEntry',
        game: 'poe2',
        name: { en: 'Frozen Mandibles', zh: '冰封巨颚虫', zhTw: '冰封巨顎蟲' },
        role: 'damage',
        summary: { en: 'No category', zh: '无分类', zhTw: '無分類' },
        searchKeywords: [],
        damageMult: 1.9,
        attackTime: 1.05,
        lifeMult: 1.35,
        critChance: 10,
        poe2SpectreSpirit: 38,
        poe2CompanionSpiritPct: 24.9,
        minionSkillTypes: [],
        modFlags: 0,
        keywordFlags: 0,
      },
    ];

    const result = searchPoe2SpectreCatalog({
      selectorKind: 'poe2-companion',
      catalog: mixedCatalog,
    });
    expect(result.totalEligible).toBe(1);
    expect(result.items.map((e) => e.id)).toEqual(['Metadata/Monsters/Test/TaggedBeast']);
  });

  it('aligns displayed default PoE 2 spectre skill index to 1 and clamps out-of-range values (H3)', () => {
    registerPoe2SpectresData(SYNTHETIC_POE2_PAYLOAD);
    const vaal = getSpectreCompanionCatalog('poe2').find(
      (e) => e.id === 'Metadata/Monsters/Test/VaalGuardOil',
    )!;
    // skills = [MeleeAtAnimationSpeed, VaalOilGrenade] -> default must be 1 (skills[0])
    expect(resolveDisplayedPoe2SpectreSkillIndex(vaal.skills, undefined)).toBe(1);
    expect(resolveDisplayedPoe2SpectreSkillIndex(vaal.skills, 1)).toBe(1);
    expect(resolveDisplayedPoe2SpectreSkillIndex(vaal.skills, 2)).toBe(2);
    expect(resolveDisplayedPoe2SpectreSkillIndex(vaal.skills, 99)).toBe(2);
    expect(resolveDisplayedPoe2SpectreSkillIndex(vaal.skills, 0)).toBe(1);
    expect(resolveDisplayedPoe2SpectreSkillIndex(undefined, 2)).toBe(1);
  });

  it('localizes HP/DMG stat chips in Poe2SpectrePickerModal across zh-CN, zh-TW, and en (L1)', () => {
    registerPoe2SpectresData(SYNTHETIC_POE2_PAYLOAD);

    const zhCnHtml = renderToStaticMarkup(
      createElement(Poe2SpectrePickerModal, {
        open: true,
        selectorKind: 'poe2-spectre',
        locale: 'zh-CN',
        onSelect: () => {},
        onClose: () => {},
      }),
    );
    expect(zhCnHtml).toContain('生命 ');
    expect(zhCnHtml).toContain('伤害 ');
    expect(zhCnHtml).not.toMatch(/\bHP\s+\d/);
    expect(zhCnHtml).not.toMatch(/\bDMG\s+\d/);

    const zhTwHtml = renderToStaticMarkup(
      createElement(Poe2SpectrePickerModal, {
        open: true,
        selectorKind: 'poe2-spectre',
        locale: 'zh-TW',
        onSelect: () => {},
        onClose: () => {},
      }),
    );
    expect(zhTwHtml).toContain('生命 ');
    expect(zhTwHtml).toContain('傷害 ');
    expect(zhTwHtml).not.toMatch(/\bHP\s+\d/);
    expect(zhTwHtml).not.toMatch(/\bDMG\s+\d/);

    const enHtml = renderToStaticMarkup(
      createElement(Poe2SpectrePickerModal, {
        open: true,
        selectorKind: 'poe2-spectre',
        locale: 'en',
        onSelect: () => {},
        onClose: () => {},
      }),
    );
    expect(enHtml).toContain('HP ');
    expect(enHtml).toContain('DMG ');
  });

  it('clears stale skillMinionSkillCalcs on PoE 2 monster switch or clear (R3-M2)', () => {
    let build = createEmptyBuild('poe2');
    build.skills = [
      {
        id: 'sg_spec',
        label: 'Spectre',
        enabled: true,
        gems: [
          {
            instanceId: 'g_spec',
            gemId: 'poe2_summonspectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/VaalMonsters/Living/VaalGuardMortarLiving',
            skillMinionSkill: 2,
            skillMinionSkillCalcs: 3,
          },
        ],
      },
    ];
    // Switching monster clears both skillMinionSkill and skillMinionSkillCalcs
    build = applySpectreOrCompanionSelection(
      build,
      'sg_spec',
      'g_spec',
      'Metadata/Monsters/Wraith/WraithSpookyColdSpectre',
    );
    expect(build.skills[0]!.gems[0]!.skillMinionSkill).toBeUndefined();
    expect(build.skills[0]!.gems[0]!.skillMinionSkillCalcs).toBeUndefined();

    // Clearing monster restores unbound Bind Spectre / Tame Beast, drops stale skillIdAttr, and clears skillMinionSkillCalcs (R5)
    build.skills[0]!.gems[0]!.skillMinionSkillCalcs = 2;
    build.skills[0]!.gems[0]!.skillIdAttr = 'SummonSpectrePlayer';
    build = applySpectreOrCompanionSelection(build, 'sg_spec', 'g_spec', null);
    expect(build.skills[0]!.gems[0]!.gemId).toBe('poe2_bindspectre');
    expect(build.skills[0]!.gems[0]!.skillMinion).toBeUndefined();
    expect(build.skills[0]!.gems[0]!.skillMinionSkillCalcs).toBeUndefined();
    expect(build.skills[0]!.gems[0]!.skillIdAttr).toBeUndefined();

    let beastClearBuild = createEmptyBuild('poe2');
    beastClearBuild.skills = [
      {
        id: 'sg_beast',
        label: 'Beast',
        enabled: true,
        gems: [
          {
            instanceId: 'g_beast',
            gemId: 'poe2_summonbeast',
            skillIdAttr: 'SummonBeastPlayer',
            nameSpec: 'Werewolf Prowler',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/Werewolves/WerewolfProwler1',
            skillMinionSkill: 2,
          },
        ],
      },
    ];
    beastClearBuild = applySpectreOrCompanionSelection(beastClearBuild, 'sg_beast', 'g_beast', null);
    expect(beastClearBuild.skills[0]!.gems[0]!.gemId).toBe('poe2_tamebeast');
    expect(beastClearBuild.skills[0]!.gems[0]!.skillMinion).toBeUndefined();
    expect(beastClearBuild.skills[0]!.gems[0]!.skillIdAttr).toBeUndefined();
    expect(beastClearBuild.skills[0]!.gems[0]!.nameSpec).toBeUndefined();
  });

  it('preserves skillMinionSkill and skillMinionSkillCalcs when reselecting a name-only Spectre and allows Hulking Minions on bound gems (R4)', () => {
    registerGemsData(
      'poe2',
      JSON.parse(
        fs.readFileSync(
          new URL('../../../public/data/poe2-gems.json', import.meta.url),
          'utf8',
        ),
      ),
    );
    const officialPayload = JSON.parse(
      fs.readFileSync(
        new URL('../../../public/data/poe2-spectres.json', import.meta.url),
        'utf8',
      ),
    );
    registerPoe2SpectresData(officialPayload);

    // Reselecting name-only Lightless Moray must preserve skillMinionSkill=3 and skillMinionSkillCalcs=2
    let build = createEmptyBuild('poe2');
    build.skills = [
      {
        id: 'sg_moray',
        label: 'Moray',
        enabled: true,
        gems: [
          {
            instanceId: 'g_moray',
            gemId: 'poe2_bindspectre',
            nameSpec: 'Spectre: Lightless Moray',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinionSkill: 3,
            skillMinionSkillCalcs: 2,
          },
        ],
      },
    ];
    build = applySpectreOrCompanionSelection(
      build,
      'sg_moray',
      'g_moray',
      'Metadata/Monsters/LeagueAbyss/Lightless/MorayClanCasterSpectre',
    );
    expect(build.skills[0]!.gems[0]!.skillMinion).toBe(
      'Metadata/Monsters/LeagueAbyss/Lightless/MorayClanCasterSpectre',
    );
    expect(build.skills[0]!.gems[0]!.skillMinionSkill).toBe(3);
    expect(build.skills[0]!.gems[0]!.skillMinionSkillCalcs).toBe(2);

    // analyzeSkillGroupSupportStatus uses resolved SummonSpectre / SummonBeast def so Hulking Minions is compatible
    const poe2Gems = getGemsForGame('poe2');
    const hulking = poe2Gems.find((g) => /hulking minions/i.test(g.name.en) && g.category === 'support');
    expect(hulking).toBeDefined();
    const bindAnalysis = analyzeSkillGroupSupportStatus(build, build.skills[0], poe2Gems, 'en');
    expect(bindAnalysis.evaluateCandidate(hulking!).ok).toBe(true);

    const tameBuild = createEmptyBuild('poe2');
    tameBuild.skills = [
      {
        id: 'sg_tame',
        label: 'Tame',
        enabled: true,
        gems: [
          {
            instanceId: 'g_tame',
            gemId: 'poe2_tamebeast',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/Werewolves/WerewolfProwler1',
          },
        ],
      },
    ];
    const tameAnalysis = analyzeSkillGroupSupportStatus(tameBuild, tameBuild.skills[0], poe2Gems, 'en');
    expect(tameAnalysis.evaluateCandidate(hulking!).ok).toBe(true);

    // R8: Clearing or binding a leading Companion remaps group.mainActiveSkillIndex by identity (Frost Wraith stays selected!)
    const spark = poe2Gems.find((g) => g.name.en === 'Spark' && g.category === 'active')!;
    let remapBuild = createEmptyBuild('poe2');
    remapBuild.skills = [
      {
        id: 'sg_remap',
        label: 'Remap',
        enabled: true,
        mainActiveSkillIndex: 2, // Frost Wraith (#2 after Prowler #1)
        gems: [
          {
            instanceId: 'g_prowler',
            gemId: 'poe2_summonbeast',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/Werewolves/WerewolfProwler1',
          },
          {
            instanceId: 'g_frost',
            gemId: 'poe2_summonspectre',
            level: 20,
            quality: 0,
            enabled: true,
            skillMinion: 'Metadata/Monsters/Wraith/WraithSpookyColdSpectre',
          },
          {
            instanceId: 'g_spark',
            gemId: spark.id,
            level: 20,
            quality: 0,
            enabled: true,
          },
        ],
      },
    ];
    // Clear Prowler (#1) -> Frost Wraith becomes #1, so mainActiveSkillIndex must remap from 2 -> undefined (1), NOT stay 2 (Spark)!
    remapBuild = applySpectreOrCompanionSelection(remapBuild, 'sg_remap', 'g_prowler', null);
    expect(remapBuild.skills[0]!.mainActiveSkillIndex).toBeUndefined();
    // Bind Prowler back (#1) -> Frost Wraith shifts back to #2, so mainActiveSkillIndex remaps to 2!
    remapBuild = applySpectreOrCompanionSelection(
      remapBuild,
      'sg_remap',
      'g_prowler',
      'Metadata/Monsters/Werewolves/WerewolfProwler1',
    );
    expect(remapBuild.skills[0]!.mainActiveSkillIndex).toBe(2);
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Build, Item } from '@webpob/core';
import {
  createEmptyBuild,
  hydrateCompactTree,
  registerBaseItems,
  registerGemsData,
  registerTreeData,
  type CompactBaseItemsPayload,
  type CompactGemsPayload,
  type CompactTreePayload,
} from '@webpob/data';
import { calculateBuild } from '@webpob/calc';
import { resolveSkillGemQualityBadge } from './skillGemQuality';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../../public/data');

describe('resolveSkillGemQualityBadge & per-active-gem quality map (F8)', () => {
  beforeAll(() => {
    const poe1TreeRaw = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'poe1-tree-3_30.json'), 'utf8'),
    ) as CompactTreePayload;
    registerTreeData(hydrateCompactTree(poe1TreeRaw));
    registerGemsData(
      'poe1',
      JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-gems.json'), 'utf8')) as CompactGemsPayload,
    );
    registerBaseItems(
      JSON.parse(fs.readFileSync(path.join(dataDir, 'poe1-bases.json'), 'utf8')) as CompactBaseItemsPayload,
    );
  });

  it('distinguishes sibling active gems with identical base quality in the same filtered slot and preserves non-main local/support quality', () => {
    const base = createEmptyBuild('poe1');
    const spellQualGloves: Item = {
      id: 'gloves_spell_q',
      name: 'Spell Quality Gloves',
      baseName: 'Sorcerer Gloves',
      rarity: 'RARE',
      slotType: 'Gloves',
      quality: 0,
      implicits: [],
      explicits: ['+10% to Quality of Socketed Spell Gems'],
    };
    const enhanceHelm: Item = {
      id: 'helm_local_q',
      name: 'Local Quality Helm',
      baseName: 'Hubris Circlet',
      rarity: 'RARE',
      slotType: 'Helmet',
      quality: 0,
      implicits: [],
      explicits: ['+6% to Quality of Socketed Gems'],
    };

    const makeBuild = (mainActiveSkillIndex: number): Build => ({
      ...base,
      level: 90,
      classId: 'witch',
      mainSkillGroupId: 'sg_gloves',
      items: {
        [spellQualGloves.id]: spellQualGloves,
        [enhanceHelm.id]: enhanceHelm,
      },
      equipped: {
        Gloves: spellQualGloves.id,
        Helmet: enhanceHelm.id,
      },
      skills: [
        {
          id: 'sg_gloves',
          label: 'Gloves Dual Active',
          enabled: true,
          slot: 'Gloves',
          mainActiveSkillIndex,
          gems: [
            { instanceId: 'gem_fb', gemId: 'poe1_fireball', level: 20, quality: 20, enabled: true },
            { instanceId: 'gem_cl', gemId: 'poe1_cleave', level: 20, quality: 20, enabled: true },
          ],
        },
        {
          id: 'sg_helm_nonmain',
          label: 'Non-Main Enhance Group',
          enabled: true,
          slot: 'Helmet',
          gems: [
            { instanceId: 'gem_arc', gemId: 'poe1_arc', level: 20, quality: 20, enabled: true },
            { instanceId: 'gem_enh', gemId: 'poe1_supportenhance', level: 4, quality: 0, enabled: true },
          ],
        },
      ],
      config: {
        ...base.config,
        customMods: '+5% to Quality of all Skill Gems',
      },
    });

    // 1. Fireball selected as main active: Fireball gets +15% (10% Spell + 5% Global) -> 35%,
    // while sibling 20Q Cleave in the SAME Gloves MUST only get +5% Global -> 25% (NOT +15% -> 35%!)
    const fbMainBuild = makeBuild(1);
    const fbOut = calculateBuild(fbMainBuild);
    expect(fbOut.offence.mainSkillGemInstanceId).toBe('gem_fb');
    expect(resolveSkillGemQualityBadge(fbMainBuild.skills[0]!.gems[0]!, fbOut.offence)).toEqual({
      qualityBonus: 15,
      effectiveQuality: 35,
    });
    expect(resolveSkillGemQualityBadge(fbMainBuild.skills[0]!.gems[1]!, fbOut.offence)).toEqual({
      qualityBonus: 5,
      effectiveQuality: 25,
    });

    // Non-main group in Helmet MUST preserve BOTH local +6% Socketed Gems AND Enhance Lv4 (+24%) + 5% Global = +35% -> 55%
    expect(resolveSkillGemQualityBadge(fbMainBuild.skills[1]!.gems[0]!, fbOut.offence)).toEqual({
      qualityBonus: 35,
      effectiveQuality: 55,
    });

    // 2. Switching main active to Cleave (index 2) keeps Fireball at +15% -> 35% and Cleave at +5% -> 25%
    const clMainBuild = makeBuild(2);
    const clOut = calculateBuild(clMainBuild);
    expect(clOut.offence.mainSkillGemInstanceId).toBe('gem_cl');
    expect(resolveSkillGemQualityBadge(clMainBuild.skills[0]!.gems[0]!, clOut.offence)).toEqual({
      qualityBonus: 15,
      effectiveQuality: 35,
    });
    expect(resolveSkillGemQualityBadge(clMainBuild.skills[0]!.gems[1]!, clOut.offence)).toEqual({
      qualityBonus: 5,
      effectiveQuality: 25,
    });

    // 3. Item-granted active skills (`fromItem: true`) never render a gem quality bonus badge
    expect(
      resolveSkillGemQualityBadge(
        { instanceId: 'item_skill', quality: 0, fromItem: true },
        fbOut.offence,
      ),
    ).toBeNull();
  });

  it('preserves exact quality badges across main-skill switching for The Squire and item-granted Enhance (R2-1)', () => {
    const base = createEmptyBuild('poe1');
    const wand: Item = {
      id: 'w1_wand_ui',
      name: 'Test Wand',
      baseName: 'Prophecy Wand',
      rarity: 'RARE',
      slotType: 'Weapon 1',
      sockets: 'W-W-W',
      quality: 0,
      implicits: [],
      explicits: [],
    };
    const squire: Item = {
      id: 'w2_squire_ui',
      name: 'The Squire',
      baseName: 'Elegant Round Shield',
      rarity: 'UNIQUE',
      slotType: 'Weapon 2',
      sockets: 'W-W-W',
      quality: 0,
      implicits: [],
      explicits: ['Socketed Support Gems can also Support Skills from your Main Hand'],
    };
    const makeBuild = (mainSkillGroupId: string): Build => ({
      ...base,
      level: 90,
      classId: 'witch',
      items: { [wand.id]: wand, [squire.id]: squire },
      equipped: { 'Weapon 1': wand.id, 'Weapon 2': squire.id },
      skills: [
        {
          id: 'sg_fb',
          label: 'Wand Fireball',
          enabled: true,
          slot: 'Weapon 1',
          gems: [{ instanceId: 'fb_mh', gemId: 'poe1_fireball', level: 20, quality: 20, enabled: true }],
        },
        {
          id: 'sg_sq',
          label: 'Squire Enhance',
          enabled: true,
          slot: 'Weapon 2',
          gems: [{ instanceId: 'enh_sq', gemId: 'poe1_supportenhance', level: 4, quality: 0, enabled: true }],
        },
        {
          id: 'sg_arc',
          label: 'Helmet Arc',
          enabled: true,
          slot: 'Helmet',
          gems: [{ instanceId: 'arc_h', gemId: 'poe1_arc', level: 20, quality: 20, enabled: true }],
        },
      ],
      mainSkillGroupId,
    });

    const fbMain = calculateBuild(makeBuild('sg_fb'));
    const arcMain = calculateBuild(makeBuild('sg_arc'));
    const fbInst = { instanceId: 'fb_mh', quality: 20 };

    expect(resolveSkillGemQualityBadge(fbInst, fbMain.offence)).toEqual({
      qualityBonus: 24,
      effectiveQuality: 44,
    });
    expect(resolveSkillGemQualityBadge(fbInst, arcMain.offence)).toEqual({
      qualityBonus: 24,
      effectiveQuality: 44,
    });
  });
});

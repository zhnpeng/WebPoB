import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput } from '@webpob/core';
import {
  hydrateCompactTree, registerBaseItems, registerClassesData, registerGemsData,
  registerTimelessJewelData, registerTreeData, setLatestTreeVersion,
} from '@webpob/data';
import { parseCharacterJsonToBuild } from '../characterImporter.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';
import { POE2_V1_JEWEL_SLOTS } from './exportMetadata.js';

let calculateBuild: (build: Build) => CalcOutput;
beforeAll(async () => {
  // The calculator consumes codec, so keep this reverse integration dependency test-only.
  ({ calculateBuild } = await vi.importActual<{ calculateBuild: typeof calculateBuild }>('@webpob/calc'));
  const read = (file: string) => JSON.parse(readFileSync(
    new URL(`../../../../apps/web/public/data/poe2-${file}.json`, import.meta.url), 'utf8',
  ));
  registerBaseItems(read('bases'));
  registerClassesData('poe2', read('classes'));
  registerGemsData('poe2', read('gems'));
  registerTimelessJewelData('poe2', read('timeless-jewels'));
  registerTreeData(hydrateCompactTree(read('tree-1_0')));
  setLatestTreeVersion('poe2', '1_0');
}, 60_000);

// Connected Witch paths to the socket, Pain Attunement, Heart of the Brave and Holy Protector.
const hashes = [
  54447, 4739, 22419, 18407, 47555, 53697, 3041, 59795, 10156, 6744, 49357, 32194, 28002,
  49938, 30494, 11741, 39131, 55596, 45569, 2672, 28267, 38615, 47931, 33722, 55048, 16820,
  7527, 4140, 4725, 49593, 34493, 54964, 23078,
];

function character(name: string, explicitMods: string[], skillOverrides: Record<number, { name?: string; stats: string[] }>) {
  return parseCharacterJsonToBuild({ game: 'poe2', itemsJson: { character: {
    class: 'Witch', level: 90, equipment: [], skills: [],
    passives: { hashes, skill_overrides: {
      ...skillOverrides, 33722: { stats: ['+5 to Intelligence'] }, 47931: { stats: ['  '] },
    } },
    jewels: [{
      id: 'timeless', inventoryId: 'PassiveJewels', x: POE2_V1_JEWEL_SLOTS.indexOf(38615),
      frameType: 3, name, baseType: 'Timeless Jewel', explicitMods,
    }],
  } } });
}

describe('PoE 2 character skill_overrides for conquered notables', () => {
  it.each([
    ['Remembrancing 100 songworthy deeds by the line of Medved', 'Passives in radius are Conquered by the Kalguur',
      'Scorched Earth', '40% increased Fire Damage', '+15 to Intelligence'],
    ['纪念 100 件梅德维德世系值得传唱的事迹', '范围内的天赋被卡古兰抑制',
      '焦土', '[Fire|火焰]伤害提高 40%', '+15 智慧'],
    ['緬懷100個梅德偉血脈值得歌頌的事蹟', '範圍內的天賦被卡古爾征服',
      '焦土', '增加40%[Fire|火焰]傷害', '+15智慧'],
  ])('keeps mixed damage and attribute overrides for %s', (seed, conquest, name, damage, int) => {
    const build = character('Heroic Tragedy', [seed, conquest], {
      16820: { name: '[Passive|' + name + ']', stats: [damage + '\n' + int] },
    });
    expect(build.tree.attributeOverrides).toEqual({ 33722: 'int' });
    expect(build.tree.nodeOverrides).toEqual({
      16820: { name: 'Scorched Earth', stats: ['40% increased Fire Damage', '+15 to Intelligence'] },
    });
    for (const b of [build, xmlToBuild(buildToPobXml(build))]) {
      expect(b.tree.nodeOverrides).toEqual(build.tree.nodeOverrides);
      expect(b.items[b.tree.socketedJewels![38615]!]!.explicits)
        .toContain('Remembrancing 100 songworthy deeds by the line of Medved');
      expect(calculateBuild(b).defence.int).toBe(35);
    }
  });

  it.each([
    ['Glorifying the defilement of 100 souls in tribute to Amanamu', 'Passives in radius are Conquered by the Abyssals',
      'Disciple of Darkness', '20% increased Tribute', 'Ancient Bastion', '4% increased maximum Energy Shield per 10 Tribute'],
    ['赞颂以阿曼娜姆之名亵渎的 100 个灵魂', '范围内的天赋被深渊抑制',
      '黑暗门徒', '贡品提高 20%', '远古坚堡', '每有 10 个贡品，能量护盾上限提高 4%'],
    ['以100個玷污的靈魂榮耀阿姆納姆之名', '範圍內的天賦被深淵征服',
      '黑暗門徒', '增加20%貢禮', '遠古堅堡', '每有10貢禮，增加4%最大能量護盾'],
  ])('evaluates Tribute from imported notables for %s', (seed, conquest, disciple, tribute, bastion, es) => {
    const build = character('Undying Hate', [seed, conquest], {
      16820: { name: disciple, stats: [tribute] }, 23078: { name: bastion, stats: [es] },
    });
    expect(build.tree.nodeOverrides).toEqual({
      16820: { name: 'Disciple of Darkness', stats: ['20% increased Tribute'] },
      23078: { name: 'Ancient Bastion', stats: ['4% increased maximum Energy Shield per 10 Tribute'] },
    });
    build.config.customMods = '+100 to maximum Energy Shield';
    for (const b of [build, xmlToBuild(buildToPobXml(build))]) {
      expect(b.tree.nodeOverrides).toEqual(build.tree.nodeOverrides);
      // Eight ordinary smalls and two attributes give 46 Tribute, increased to 55.
      expect(calculateBuild(b).defence.energyShield).toBe(120);
    }
  });
});

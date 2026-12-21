import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { exportPoe2, exportPoe2QuestRewards } from './exportTreeNodeSprites.js';

const tmpDirs: string[] = [];
const BASE = 'art/textures/interface/2d/2dart/uiimages/ingame/passivetree/';

function defaultDdsCoords(): Record<string, Record<string, number>> {
  return {
    'skills_168_168_BC7.dds.zst': Object.fromEntries(
      Array.from({ length: 24 }, (_, idx) => [`${BASE}bonusicons/icon_${idx}.dds`, idx]),
    ),
    'group-background_188_188_BC7.dds.zst': {
      [`${BASE}bonusbgbuttonhover.dds`]: 0,
      [`${BASE}bonusbgbuttonnormal.dds`]: 1,
      [`${BASE}bonusbg.dds`]: 2,
    },
    'group-background_108_108_BC7.dds.zst': {
      GoldenNumber1: 0,
      GoldenNumber2: 1,
      GoldenNumber3: 2,
    },
  };
}

function makeFixture(opts: {
  treeVersion?: string;
  nodes?: Record<string, unknown>;
  ddsCoords?: Record<string, Record<string, number>>;
}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webpob-quest-export-test-'));
  tmpDirs.push(dir);
  const outDataDir = path.join(dir, 'public/data');
  const spritesDir = path.join(outDataDir, 'sprites');
  const treeDir = path.join(dir, '.cache/upstream-pob2/src/TreeData/1_0');
  fs.mkdirSync(spritesDir, { recursive: true });
  fs.mkdirSync(treeDir, { recursive: true });

  const manifest = {
    schemaVersion: 1,
    game: 'poe2',
    treeVersion: opts.treeVersion ?? '1_0',
    supportedVersions: ['1_0', '0_5'],
    sheets: { active: 'sprites/poe2-skills-active.jpg', questRewards: 'sprites/poe2-quest-rewards.png' },
    activeIcons: {},
    inactiveIcons: {},
    nodeIcons: { '100': '0' },
    variantEffectIcons: { '47471': 'qr_0' },
    frames: {},
  };
  const manifestPath = path.join(spritesDir, 'poe2-tree-sprites.json');
  const originalManifestText = JSON.stringify(manifest);
  fs.writeFileSync(manifestPath, originalManifestText);

  fs.writeFileSync(
    path.join(treeDir, 'tree.json'),
    JSON.stringify({
      nodes: opts.nodes ?? {},
      ddsCoords: opts.ddsCoords ?? defaultDdsCoords(),
    }),
  );

  return { oracleRoot: dir, outDataDir, manifestPath, originalManifestText };
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('exportPoe2 & exportPoe2QuestRewards fail-fast validation', () => {
  it('rejects non-1_0 sprite catalogs without modifying the manifest', () => {
    const { oracleRoot, outDataDir, manifestPath, originalManifestText } = makeFixture({ treeVersion: '0_5' });
    expect(() => exportPoe2QuestRewards({ oracleRoot, outDataDir })).toThrow(/1_0 sprite catalog/);
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe(originalManifestText);
  });

  it('rejects upstream trees with zero isQuestReward nodes before writing outputs', () => {
    const { oracleRoot, outDataDir, manifestPath, originalManifestText } = makeFixture({ nodes: {} });
    expect(() => exportPoe2QuestRewards({ oracleRoot, outDataDir })).toThrow(/zero isQuestReward nodes/);
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe(originalManifestText);
    expect(fs.existsSync(path.join(outDataDir, 'sprites/poe2-quest-rewards.png'))).toBe(false);
  });

  it('rejects quest reward trees with zero variant options before writing outputs', () => {
    const { oracleRoot, outDataDir, manifestPath, originalManifestText } = makeFixture({
      nodes: {
        '7855': { skill: 7855, isQuestReward: true, icon: `${BASE}bonusicons/icon_0.dds` },
      },
    });
    expect(() => exportPoe2QuestRewards({ oracleRoot, outDataDir })).toThrow(/zero quest reward variant options/);
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe(originalManifestText);
    expect(fs.existsSync(path.join(outDataDir, 'sprites/poe2-quest-rewards.png'))).toBe(false);
  });

  it('rejects quest options missing a valid integer effectId instead of publishing an undefined key', () => {
    const { oracleRoot, outDataDir, manifestPath, originalManifestText } = makeFixture({
      nodes: {
        '7855': {
          skill: 7855,
          isQuestReward: true,
          icon: `${BASE}bonusicons/icon_0.dds`,
          options: [{ icon: `${BASE}bonusicons/icon_1.dds` }],
        },
      },
    });
    expect(() => exportPoe2QuestRewards({ oracleRoot, outDataDir })).toThrow(/Invalid quest option effectId/);
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe(originalManifestText);
    expect(fs.existsSync(path.join(outDataDir, 'sprites/poe2-quest-rewards.png'))).toBe(false);
  });

  it('validates quest reward icons before exportPoe2 overwrites the existing manifest', () => {
    const { oracleRoot, outDataDir, manifestPath, originalManifestText } = makeFixture({
      nodes: {
        '7855': {
          skill: 7855,
          isQuestReward: true,
          icon: `${BASE}bonusicons/missing_icon.dds`,
          options: [{ effectId: 47471, icon: `${BASE}bonusicons/icon_1.dds` }],
        },
      },
    });
    expect(() => exportPoe2({ oracleRoot, outDataDir })).toThrow(/Unknown quest icon/);
    // Existing manifest (with questRewards) must remain untouched when quest validation fails.
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe(originalManifestText);
    expect(fs.existsSync(path.join(outDataDir, 'sprites/poe2-skills-active.jpg'))).toBe(false);
  });

  it('keeps default exportPoe2 targeting 1_0 with atomic quest rewards inclusion', () => {
    const src = fs.readFileSync(new URL('./exportTreeNodeSprites.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/export function exportPoe2[\s\S]*?const treeVersion = '1_0';/);
    expect(src).toMatch(/const includeQuestRewards = options\?\.includeQuestRewards \?\? true;/);
    expect(src).toMatch(/function main\(\)\s*\{[\s\S]*?exportPoe1\(\);\s*exportPoe2\(\);\s*\}/);
  });
});

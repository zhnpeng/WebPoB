import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  exportPoe2,
  exportPoe2QuestRewards,
  publishStagedSpriteOutputs,
  validateBc7Crop,
} from './exportTreeNodeSprites.js';

const tmpDirs: string[] = [];
const BASE = 'art/textures/interface/2d/2dart/uiimages/ingame/passivetree/';

function defaultDdsCoords(): Record<string, Record<string, number | number[]>> {
  return {
    'skills_168_168_BC7.dds.zst': Object.fromEntries(
      Array.from({ length: 24 }, (_, idx) => [`${BASE}bonusicons/icon_${idx}.dds`, [0, 0, 159, 159, idx + 1]]),
    ),
    'group-background_188_188_BC7.dds.zst': {
      [`${BASE}bonusbgbuttonhover.dds`]: [0, 0, 179, 179, 1],
      [`${BASE}bonusbgbuttonnormal.dds`]: [0, 0, 179, 179, 2],
      [`${BASE}bonusbg.dds`]: [0, 0, 179, 179, 3],
    },
    'group-background_108_108_BC7.dds.zst': {
      GoldenNumber1: [0, 0, 99, 99, 1],
      GoldenNumber2: [0, 0, 99, 99, 2],
      GoldenNumber3: [0, 0, 99, 99, 3],
    },
  };
}

function makeFixture(opts: {
  treeVersion?: string;
  nodes?: Record<string, unknown>;
  ddsCoords?: Record<string, Record<string, number | number[]>>;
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

  return { oracleRoot: dir, outDataDir, spritesDir, manifestPath, originalManifestText };
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('exportPoe2 & exportPoe2QuestRewards fail-fast validation and atomic publishing', () => {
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

  it('rejects out-of-bounds or non-positive BC7 crops in both metadata validation and slice decoding', () => {
    const badCoords = defaultDdsCoords();
    badCoords['skills_168_168_BC7.dds.zst']![`${BASE}bonusicons/icon_0.dds`] = [0, 0, 999, 159, 1];
    const { oracleRoot, outDataDir, manifestPath, originalManifestText } = makeFixture({
      nodes: {
        '7855': {
          skill: 7855,
          isQuestReward: true,
          icon: `${BASE}bonusicons/icon_0.dds`,
          options: [{ effectId: 47471, icon: `${BASE}bonusicons/icon_1.dds` }],
        },
      },
      ddsCoords: badCoords,
    });
    expect(() => exportPoe2QuestRewards({ oracleRoot, outDataDir })).toThrow(/Invalid BC7 crop/);
    expect(() => exportPoe2({ oracleRoot, outDataDir })).toThrow(/Invalid BC7 crop/);
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe(originalManifestText);

    expect(() => validateBc7Crop('test', [0, 0, 999, 159], 168, 168)).toThrow(/Invalid BC7 crop/);
    expect(() => validateBc7Crop('test', [-1, 0, 159, 159], 168, 168)).toThrow(/Invalid BC7 crop/);
    expect(() => validateBc7Crop('test', [0, 0, 0, 159], 168, 168)).toThrow(/Invalid BC7 crop/);
    expect(() => validateBc7Crop('test', [0, 0, 159, 159], 168, 168)).not.toThrow();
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
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe(originalManifestText);
    expect(fs.existsSync(path.join(outDataDir, 'sprites/poe2-skills-active.jpg'))).toBe(false);
  });

  it('preserves live sprite files and manifest when staged encoding fails partway and cleans staging dirs', () => {
    const { spritesDir, manifestPath, originalManifestText } = makeFixture({});
    const liveSheet = path.join(spritesDir, 'poe2-skills-active.jpg');
    fs.writeFileSync(liveSheet, 'original-live-sheet');

    expect(() =>
      publishStagedSpriteOutputs(spritesDir, (stageDir) => {
        const stagedSheet = path.join(stageDir, 'poe2-skills-active.jpg');
        fs.writeFileSync(stagedSheet, 'new-sheet-bytes');
        throw new Error('Simulated quest PNG encode failure');
      }),
    ).toThrow(/Simulated quest PNG encode failure/);

    expect(fs.readFileSync(liveSheet, 'utf8')).toBe('original-live-sheet');
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe(originalManifestText);
    expect(fs.readdirSync(spritesDir).filter((name) => name.startsWith('.stage-'))).toEqual([]);

    const result = publishStagedSpriteOutputs(spritesDir, (stageDir) => {
      const stagedSheet = path.join(stageDir, 'poe2-skills-active.jpg');
      const stagedManifest = path.join(stageDir, 'poe2-tree-sprites.json');
      fs.writeFileSync(stagedSheet, 'committed-sheet-bytes');
      fs.writeFileSync(stagedManifest, '{"committed":true}');
      return {
        moves: [
          { stagedPath: stagedSheet, finalPath: liveSheet },
          { stagedPath: stagedManifest, finalPath: manifestPath },
        ],
        result: 42,
      };
    });
    expect(result).toBe(42);
    expect(fs.readFileSync(liveSheet, 'utf8')).toBe('committed-sheet-bytes');
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe('{"committed":true}');
    expect(fs.readdirSync(spritesDir).filter((name) => name.startsWith('.stage-'))).toEqual([]);
  });

  it('rolls back replaced and newly created sheets when a later manifest rename fails', () => {
    const { spritesDir, manifestPath, originalManifestText } = makeFixture({});
    const existingSheet = path.join(spritesDir, 'poe2-timeless-icons.jpg');
    fs.writeFileSync(existingSheet, 'old-timeless-jpeg');

    // Case 1: Replacing an existing sheet succeeds, then manifest rename fails with EACCES
    expect(() =>
      publishStagedSpriteOutputs(
        spritesDir,
        (stageDir) => {
          const stagedSheet = path.join(stageDir, 'poe2-timeless-icons.jpg');
          const stagedManifest = path.join(stageDir, 'poe2-tree-sprites.json');
          fs.writeFileSync(stagedSheet, 'new-timeless-jpeg');
          fs.writeFileSync(stagedManifest, '{"updated":true}');
          return {
            moves: [
              { stagedPath: stagedSheet, finalPath: existingSheet },
              { stagedPath: stagedManifest, finalPath: manifestPath },
            ],
            result: null,
          };
        },
        {
          renameSync: (from, to) => {
            if (String(to) === manifestPath) {
              const err = new Error('EACCES: permission denied') as NodeJS.ErrnoException;
              err.code = 'EACCES';
              throw err;
            }
            fs.renameSync(from, to);
          },
        },
      ),
    ).toThrow(/EACCES/);
    expect(fs.readFileSync(existingSheet, 'utf8')).toBe('old-timeless-jpeg');
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe(originalManifestText);
    expect(fs.readdirSync(spritesDir).filter((name) => name.startsWith('.stage-'))).toEqual([]);

    // Case 2: Publishing a brand-new sheet succeeds, then manifest rename fails with EACCES
    const brandNewSheet = path.join(spritesDir, 'poe2-brand-new.jpg');
    expect(fs.existsSync(brandNewSheet)).toBe(false);
    expect(() =>
      publishStagedSpriteOutputs(
        spritesDir,
        (stageDir) => {
          const stagedSheet = path.join(stageDir, 'poe2-brand-new.jpg');
          const stagedManifest = path.join(stageDir, 'poe2-tree-sprites.json');
          fs.writeFileSync(stagedSheet, 'brand-new-jpeg');
          fs.writeFileSync(stagedManifest, '{"updated":true}');
          return {
            moves: [
              { stagedPath: stagedSheet, finalPath: brandNewSheet },
              { stagedPath: stagedManifest, finalPath: manifestPath },
            ],
            result: null,
          };
        },
        {
          renameSync: (from, to) => {
            if (String(to) === manifestPath) {
              const err = new Error('EACCES: permission denied') as NodeJS.ErrnoException;
              err.code = 'EACCES';
              throw err;
            }
            fs.renameSync(from, to);
          },
        },
      ),
    ).toThrow(/EACCES/);
    expect(fs.existsSync(brandNewSheet)).toBe(false);
    expect(fs.readFileSync(manifestPath, 'utf8')).toBe(originalManifestText);
    expect(fs.readdirSync(spritesDir).filter((name) => name.startsWith('.stage-'))).toEqual([]);
  });

  it('keeps default exportPoe2 targeting 1_0 with atomic quest rewards inclusion', () => {
    const src = fs.readFileSync(new URL('./exportTreeNodeSprites.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/export function exportPoe2[\s\S]*?const treeVersion = '1_0';/);
    expect(src).toMatch(/const includeQuestRewards = options\?\.includeQuestRewards \?\? true;/);
    expect(src).toMatch(/function main\(\)\s*\{[\s\S]*?exportPoe1\(\);\s*exportPoe2\(\);\s*\}/);
  });
});

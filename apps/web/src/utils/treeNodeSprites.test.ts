import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCachedArtImage } from './ascendancyArt';
import { hydrateCompactTree, type CompactTreePayload } from '@webpob/data';
import {
  getNodeSpriteScales,
  resolveAnointOilArtKey,
  resolveAnointOilCssStyle,
  resolveNodeFrameKey,
  resolveNodeSpriteDrawPlan,
  resolvePoe2AttributeChoiceIconIds,
  resolveSocketedJewelArtKey,
  type TreeNodeSpriteManifest,
} from './treeNodeSprites';

vi.mock('./ascendancyArt', () => ({ getCachedArtImage: vi.fn() }));

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DATA = path.resolve(__dirname, '../../public/data');

function readManifest(game: 'poe1' | 'poe2'): TreeNodeSpriteManifest {
  const filePath = path.join(PUBLIC_DATA, 'sprites', `${game}-tree-sprites.json`);
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as TreeNodeSpriteManifest;
}

describe('Official Passive Tree Node Sprite Manifests (PoE 1 & PoE 2)', () => {
  beforeEach(() => vi.resetAllMocks());

  it('discovers and caches official attribute sprites with manifest-specific fallbacks', () => {
    const manifest = readManifest('poe2');
    const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, 'poe2-tree-0_5.json'), 'utf8')) as CompactTreePayload);
    expect(resolvePoe2AttributeChoiceIconIds(null)).toEqual({});
    expect(resolvePoe2AttributeChoiceIconIds(readManifest('poe1'), tree.nodes)).toEqual({});
    expect(resolvePoe2AttributeChoiceIconIds(manifest)).toEqual({ str: '235', dex: '35', int: '221' });
    const icons = resolvePoe2AttributeChoiceIconIds(manifest, tree.nodes);
    expect(icons).toEqual({ str: '235', dex: '35', int: '221' });
    expect(resolvePoe2AttributeChoiceIconIds(manifest, tree.nodes)).toBe(icons);
    const futureManifest = { ...manifest, activeIcons: { custom: manifest.activeIcons['235']! }, nodeIcons: { '1': 'custom' } };
    expect(resolvePoe2AttributeChoiceIconIds(futureManifest, { 1: { id: 1, kind: 'small', stats: ['+10 to Strength'] } })).toEqual({ str: 'custom' });
    expect(resolvePoe2AttributeChoiceIconIds({ ...futureManifest, activeIcons: {} })).toEqual({});
    const legacy = { ...manifest, activeIcons: Object.fromEntries(['557', '555', '556'].map(id => [id, manifest.activeIcons['235']!])) };
    expect(resolvePoe2AttributeChoiceIconIds(legacy)).toEqual({ str: '557', dex: '555', int: '556' });
  });

  for (const version of ['1_0', '0_5']) {
    it(`renders authentic base and ascendancy sprites on PoE 2 ${version}`, () => {
      const manifest = readManifest('poe2');
      const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, `poe2-tree-${version}.json`), 'utf8')) as CompactTreePayload);
      expect(manifest.supportedVersions).toContain(version);
      vi.mocked(getCachedArtImage).mockReturnValue({} as HTMLImageElement);
      const nodes = Object.values(tree.nodes);
      for (const kind of ['small', 'notable', 'keystone', 'jewel'] as const) {
        const node = nodes.find(n => n.kind === kind && !n.ascendancyId && manifest.nodeIcons[String(n.id)])!;
        expect(node).toBeDefined();
        for (const state of ['allocated', 'unallocated', 'canAllocate'] as const) {
          expect(resolveNodeSpriteDrawPlan({ manifest, treeVersion: tree.version, node, state })).toMatchObject(kind === 'jewel' ? { frame: {} } : { icon: {}, frame: {} });
        }
      }
      const ascendancy = nodes.find(n => n.kind === 'notable' && n.ascendancyId && manifest.nodeIcons[String(n.id)])!;
      expect(resolveNodeSpriteDrawPlan({ manifest, treeVersion: tree.version, node: ascendancy, state: 'allocated' })).toMatchObject({ icon: {}, frame: {} });
    });

    it.each(['str', 'dex', 'int', undefined] as const)(`${version} renders authentic %s attribute choice and rejects replaced or mismatched nodes`, choice => {
      const manifest = readManifest('poe2');
      const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, `poe2-tree-${version}.json`), 'utf8')) as CompactTreePayload);
      const node = Object.values(tree.nodes).find(n => n.kind === 'small' && n.stats.includes('+5 to any Attribute'))!;
      const iconId = choice ? { str: '235', dex: '35', int: '221' }[choice] : manifest.nodeIcons[String(node.id)]!;
      expect(resolvePoe2AttributeChoiceIconIds(manifest, tree.nodes)).toEqual({ str: '235', dex: '35', int: '221' });
      vi.mocked(getCachedArtImage).mockReturnValue({} as HTMLImageElement);
      for (const state of ['allocated', 'unallocated'] as const) {
        const rect = (state === 'allocated' ? manifest.activeIcons : manifest.inactiveIcons)[iconId]!;
        const params = { manifest, treeVersion: tree.version, treeNodes: tree.nodes, node, state, attributeChoice: choice };
        expect(resolveNodeSpriteDrawPlan(params)?.icon).toMatchObject({ sx: rect.x, sy: rect.y, sw: rect.w, sh: rect.h });
        expect(resolveNodeSpriteDrawPlan({ ...params, replaced: true })).toBeNull();
        expect(resolveNodeSpriteDrawPlan({ ...params, treeVersion: '0_4' })).toBeNull();
      }
    });
  }

  for (const game of ['poe1', 'poe2'] as const) {
    it(`uses ${game} art only for its catalog version and effective base nodes`, () => {
      const manifest = readManifest(game);
      expect(manifest.treeVersion).toBe(game === 'poe1' ? '3_30' : '1_0');
      const id = Number(Object.keys(manifest.nodeIcons)[0]);
      const node = { id, kind: 'small' as const };
      const image = {} as HTMLImageElement;
      vi.mocked(getCachedArtImage).mockReturnValue(image);
      const params = { manifest, treeVersion: manifest.treeVersion, node, state: 'allocated' as const };
      expect(resolveNodeSpriteDrawPlan(params)?.icon?.image).toBe(image);
      expect(resolveNodeSpriteDrawPlan(params)?.frame?.image).toBe(image);
      // A historical tree can reuse exactly this ID for a different passive.
      expect(resolveNodeSpriteDrawPlan({ ...params, treeVersion: game === 'poe1' ? '3_29' : '0_4' })).toBeNull();
      expect(resolveNodeSpriteDrawPlan({ ...params, replaced: true })).toBeNull();
    });

    if (game === 'poe2') {
      it('resolves distinct version-specific icons for reused PoE 2 0_5 vs 1_0 node IDs', () => {
        const manifest = readManifest('poe2');
        const image = {} as HTMLImageElement;
        vi.mocked(getCachedArtImage).mockReturnValue(image);
        // Node 151 is Accuracy in 0_5 vs Frenzy Charge Duration in 1_0.
        const icon10 = manifest.nodeIcons['151'];
        const icon05 = manifest.versionNodeIcons?.['0_5']?.['151'];
        expect(icon10).toBeDefined();
        expect(icon05).toBeDefined();
        expect(icon05).not.toBe(icon10);
        const plan10 = resolveNodeSpriteDrawPlan({ manifest, treeVersion: '1_0', node: { id: 151, kind: 'small' }, state: 'allocated' });
        const plan05 = resolveNodeSpriteDrawPlan({ manifest, treeVersion: '0_5', node: { id: 151, kind: 'small' }, state: 'allocated' });
        const rect10 = manifest.activeIcons[icon10!]!;
        const rect05 = manifest.activeIcons[icon05!]!;
        expect(plan10?.icon).toMatchObject({ sx: rect10.x, sy: rect10.y, sw: rect10.w, sh: rect10.h });
        expect(plan05?.icon).toMatchObject({ sx: rect05.x, sy: rect05.y, sw: rect05.w, sh: rect05.h });
        expect({ sx: plan05?.icon?.sx, sy: plan05?.icon?.sy }).not.toEqual({ sx: plan10?.icon?.sx, sy: plan10?.icon?.sy });
      });
    }

    it(`keeps the complete ${game} vector fallback until both icon and frame are ready`, () => {
      const manifest = readManifest(game);
      const node = { id: Number(Object.keys(manifest.nodeIcons)[0]), kind: 'small' as const };
      const params = { manifest, treeVersion: manifest.treeVersion, node, state: 'unallocated' as const };
      const image = {} as HTMLImageElement;
      const ready = vi.fn();
      vi.mocked(getCachedArtImage).mockReturnValue(null);
      expect(resolveNodeSpriteDrawPlan({ ...params, onSheetReady: ready })).toBeNull();
      expect(getCachedArtImage).toHaveBeenCalledWith(expect.any(String), ready);
      vi.mocked(getCachedArtImage).mockImplementation(url => url.includes('frames') ? image : null);
      expect(resolveNodeSpriteDrawPlan(params)).toBeNull();
      vi.mocked(getCachedArtImage).mockImplementation(url => url.includes('frames') ? null : image);
      expect(resolveNodeSpriteDrawPlan(params)).toBeNull();
      vi.mocked(getCachedArtImage).mockReturnValue(image);
      expect(resolveNodeSpriteDrawPlan(params)).toMatchObject({ icon: { image }, frame: { image } });
    });
  }

  it('preserves all mastery states and socketed jewel artwork in matching catalogs', () => {
    const image = {} as HTMLImageElement;
    vi.mocked(getCachedArtImage).mockReturnValue(image);
    const manifest = readManifest('poe1');
    const [id, mastery] = Object.entries(manifest.masteryIcons!)[0]!;
    for (const [state, connected, key] of [
      ['unallocated', false, mastery.i], ['canAllocate', true, mastery.c], ['allocated', true, mastery.a],
    ] as const) {
      const rect = manifest.activeIcons[key]!;
      expect(resolveNodeSpriteDrawPlan({ manifest, treeVersion: manifest.treeVersion,
        node: { id: Number(id), kind: 'mastery' }, state, masteryConnected: connected })?.icon)
        .toMatchObject({ image, sx: rect.x, sy: rect.y, sw: rect.w, sh: rect.h });
    }
    const p2 = readManifest('poe2');
    expect(resolveNodeSpriteDrawPlan({ manifest: p2, treeVersion: p2.treeVersion,
      node: { id: 1, kind: 'jewel' }, state: 'allocated', socketedJewel: { name: 'Heroic Tragedy', baseName: 'Timeless Jewel' } }))
      .toMatchObject({ frame: { image }, jewel: { image } });
  });

  for (const game of ['poe1', 'poe2'] as const) {
    it(`ships valid ${game} sprite manifest, sheets on disk, and 3-state metallic frames`, () => {
      const manifest = readManifest(game);
      expect(manifest.schemaVersion).toBe(1);
      expect(manifest.game).toBe(game);

      // Every referenced sprite sheet must exist under apps/web/public/data/
      for (const relPath of Object.values(manifest.sheets)) {
        const abs = path.join(PUBLIC_DATA, relPath);
        expect(fs.existsSync(abs), `missing sheet ${relPath}`).toBe(true);
        expect(fs.statSync(abs).size).toBeGreaterThan(1024);
      }

      // All 4 base node kinds + Ascendancy Small/Large must have all 3 official frame states
      for (const tier of ['normal', 'notable', 'keystone', 'jewel', 'ascSmall', 'ascLarge']) {
        for (const state of ['unallocated', 'canAllocate', 'allocated'] as const) {
          const rect = manifest.frames[`${tier}_${state}`];
          expect(rect, `${game} missing frame ${tier}_${state}`).toBeDefined();
          expect(manifest.sheets[rect!.s]).toBeDefined();
          expect(rect!.w).toBeGreaterThan(16);
          expect(rect!.h).toBeGreaterThan(16);
        }
      }

      // Thousands of passive nodes must be mapped to both active and inactive icons
      const nodeEntries = Object.entries(manifest.nodeIcons);
      expect(nodeEntries.length).toBeGreaterThan(game === 'poe1' ? 2800 : 4000);
      for (const [, iconId] of nodeEntries.slice(0, 100)) {
        expect(manifest.activeIcons[iconId]).toBeDefined();
        expect(manifest.inactiveIcons[iconId]).toBeDefined();
      }
    });
  }

  it('includes PoE 1 official 3-state mastery icons', () => {
    const manifest = readManifest('poe1');
    const masteries = Object.entries(manifest.masteryIcons ?? {});
    expect(masteries.length).toBeGreaterThan(300);
    for (const [, entry] of masteries.slice(0, 30)) {
      expect(manifest.activeIcons[entry.i]).toBeDefined();
      expect(manifest.activeIcons[entry.c]).toBeDefined();
      expect(manifest.activeIcons[entry.a]).toBeDefined();
    }
  });

  it('includes PoE 2 per-ascendancy frames and socketed jewel artwork', () => {
    const manifest = readManifest('poe2');
    expect(manifest.frames['ascSmall:Abyssal Lich_allocated']).toBeDefined();
    expect(manifest.frames['ascLarge:Deadeye_canAllocate']).toBeDefined();
    expect(Object.keys(manifest.jewelArt ?? {}).length).toBeGreaterThanOrEqual(15);
    expect(resolveSocketedJewelArtKey(manifest, { name: 'Against the Darkness', baseName: 'Time-Lost Diamond' })).toBe(
      'Against the Darkness',
    );
    expect(resolveSocketedJewelArtKey(manifest, { name: 'Blight Heart', baseName: 'Sapphire' })).toBe('Sapphire');
    expect(resolveSocketedJewelArtKey(manifest, { name: 'Heroic Tragedy', baseName: 'Timeless Jewel' })).toBe(
      'Heroic Tragedy',
    );
  });

  it('resolves semantic 3-state frame keys cleanly for both games', () => {
    const p1 = readManifest('poe1');
    const p2 = readManifest('poe2');

    expect(resolveNodeFrameKey(p1, { kind: 'small' }, 'unallocated')).toBe('normal_unallocated');
    expect(resolveNodeFrameKey(p1, { kind: 'notable' }, 'canAllocate')).toBe('notable_canAllocate');
    expect(resolveNodeFrameKey(p1, { kind: 'keystone' }, 'allocated')).toBe('keystone_allocated');
    expect(resolveNodeFrameKey(p1, { kind: 'jewel' }, 'allocated')).toBe('jewel_allocated');
    expect(resolveNodeFrameKey(p1, { kind: 'notable', ascendancyId: 'Elementalist' }, 'allocated')).toBe(
      'ascLarge_allocated',
    );
    expect(resolveNodeFrameKey(p1, { kind: 'mastery' }, 'allocated')).toBeNull();
    expect(resolveNodeFrameKey(p1, { kind: 'start' }, 'allocated')).toBeNull();

    expect(resolveNodeFrameKey(p2, { kind: 'small', ascendancyId: 'Abyssal Lich' }, 'allocated')).toBe(
      'ascSmall:Abyssal Lich_allocated',
    );
    expect(resolveNodeFrameKey(p2, { kind: 'notable', ascendancyId: 'UnknownAsc' }, 'canAllocate')).toBe(
      'ascLarge_canAllocate',
    );
  });

  it('provides sane sprite scale ratios for all node kinds', () => {
    for (const game of ['poe1', 'poe2'] as const) {
      for (const kind of ['small', 'notable', 'keystone', 'jewel', 'mastery'] as const) {
        const scales = getNodeSpriteScales(game, { kind });
        expect(scales.iconRadiusScale).toBeGreaterThan(0.7);
        expect(scales.frameDiameterScale).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('ships official oil & distilled emotion bottle icons covering all PoE 2 and PoE 1 anoint reagents', () => {
    const p1 = readManifest('poe1');
    const p2 = readManifest('poe2');

    expect(Object.keys(p1.oilArt ?? {}).length).toBe(14);
    expect(p1.oilSheetSize?.w).toBeGreaterThan(100);
    expect(resolveAnointOilArtKey(p1, 'GoldenOil')).toBe('GoldenOil');
    expect(resolveAnointOilCssStyle(p1, 'GoldenOil', 16)?.backgroundImage).toContain('poe1-oils.png');

    expect(Object.keys(p2.oilArt ?? {}).length).toBe(13);
    expect(p2.oilSheetSize?.w).toBeGreaterThan(100);
    expect(resolveAnointOilArtKey(p2, 'LiquidParanoia')).toBe('Paranoia');
    expect(resolveAnointOilArtKey(p2, 'DilutedLiquidGreed')).toBe('Greed');
    expect(resolveAnointOilArtKey(p2, 'ConcentratedLiquidIsolation')).toBe('Isolation');
    expect(resolveAnointOilArtKey(p2, 'PotentLiquidFear')).toBe('Fear');
    expect(resolveAnointOilCssStyle(p2, 'ConcentratedLiquidIsolation', 16)?.backgroundImage).toContain('poe2-oils.png');

    // Every reagent used across all 875 real PoE 2 anoint recipes must resolve to a valid emotion bottle icon
    const poe2Recipes = JSON.parse(
      fs.readFileSync(path.join(PUBLIC_DATA, 'poe2-anoint-recipes.json'), 'utf8'),
    ) as Record<string, [string, string, string]>;
    const uniqueReagents = new Set(Object.values(poe2Recipes).flat());
    expect(uniqueReagents.size).toBe(13);
    for (const reagentId of uniqueReagents) {
      expect(resolveAnointOilArtKey(p2, reagentId), `missing PoE 2 oil icon for ${reagentId}`).not.toBeNull();
    }

    // Every reagent used across all real PoE 1 anoint recipes must resolve to a valid Blight oil icon
    const poe1Recipes = JSON.parse(
      fs.readFileSync(path.join(PUBLIC_DATA, 'poe1-anoint-recipes.json'), 'utf8'),
    ) as Record<string, [string, string, string]>;
    const poe1Unique = new Set(Object.values(poe1Recipes).flat());
    expect(poe1Unique.size).toBeGreaterThanOrEqual(12);
    for (const reagentId of poe1Unique) {
      expect(resolveAnointOilArtKey(p1, reagentId), `missing PoE 1 oil icon for ${reagentId}`).not.toBeNull();
    }
  });
});

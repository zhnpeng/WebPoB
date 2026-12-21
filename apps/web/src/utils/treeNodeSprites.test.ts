import { createHash } from 'node:crypto';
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
  type SpriteRect,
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

  describe('PoE 2 1_0 campaign rewards', () => {
    const manifest = readManifest('poe2');
    const tree = hydrateCompactTree(JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, 'poe2-tree-1_0.json'), 'utf8')) as CompactTreePayload);
    const rewards = Object.values(tree.nodes).filter(node => node.isQuestReward);
    const image = {} as HTMLImageElement;
    const slice = ({ x, y, w, h }: SpriteRect) => ({ image, sx: x, sy: y, sw: w, sh: h });
    beforeEach(() => {
      vi.mocked(getCachedArtImage).mockImplementation(url => url === '/data/sprites/poe2-quest-rewards.png' ? image : null);
    });

    it('ships a hashed RGBA sheet with 48 icons, three distinct discs and three numbers', () => {
      const file = 'sprites/poe2-quest-rewards.png';
      expect(manifest.sheets.questRewards).toBe(file);
      const png = fs.readFileSync(path.join(PUBLIC_DATA, file));
      const { hashes } = JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA, 'manifest.json'), 'utf8'));
      expect(hashes[file]).toBe(createHash('sha256').update(png).digest('hex').slice(0, 10));
      expect(png.subarray(1, 4).toString()).toBe('PNG');
      expect(png[25]).toBe(6); // IHDR color type RGBA
      const positions = new Set<string>();
      const check = (rect: SpriteRect, size: number) => {
        expect(rect).toMatchObject({ s: 'questRewards', w: size, h: size });
        expect(rect.x + size).toBeLessThanOrEqual(png.readUInt32BE(16));
        expect(rect.y + size).toBeLessThanOrEqual(png.readUInt32BE(20));
        positions.add(`${rect.x},${rect.y}`);
      };
      for (let i = 0; i < 24; i++) {
        check(manifest.activeIcons[`qr_${i}`]!, 72);
        check(manifest.inactiveIcons[`qr_${i}`]!, 72);
      }
      for (const state of ['allocated', 'canAllocate', 'unallocated']) check(manifest.frames[`quest_${state}`]!, 84);
      expect(manifest.frames.questChoice_unallocated).toEqual(manifest.frames.quest_canAllocate);
      for (const number of ['1', '2', '3']) check(manifest.questChoiceNumbers![number]!, 48);
      expect(positions.size).toBe(54);
    });

    it('draws each of the 19 base icons over the appropriate disc in every allocation state', () => {
      expect(rewards).toHaveLength(19);
      for (const node of rewards) {
        const id = manifest.nodeIcons[node.id]!;
        expect(id).toMatch(/^qr_\d+$/);
        for (const state of ['allocated', 'canAllocate', 'unallocated'] as const) {
          const key = state === 'unallocated' && node.variantEffects?.length ? 'questChoice_unallocated' : `quest_${state}`;
          expect(resolveNodeFrameKey(manifest, node, state)).toBe(key);
          const icons = state === 'allocated' ? manifest.activeIcons : manifest.inactiveIcons;
          const plan = resolveNodeSpriteDrawPlan({ manifest, treeVersion: tree.version, node, state });
          expect(plan).toMatchObject({
            frameBelowIcon: true, frameDiameterScale: 1.48, iconRadiusScale: 1.33,
            frame: slice(manifest.frames[key]!), icon: slice(icons[id]!),
          });
          expect(plan?.badge).toBeUndefined();
        }
      }
    });

    it('uses the selected artwork and one-based golden badge for all 15 choices on seven rewards', () => {
      const choices = rewards.filter(node => node.variantEffects?.length);
      expect(choices).toHaveLength(7);
      expect(Object.keys(manifest.variantEffectIcons!)).toHaveLength(15);
      // Clan Relics (left/right), Venom Draught (red/green/blue), Goddess of Justice (right/left).
      const variants: Record<number, string> = {
        59392: 'qr_4', 53229: 'qr_5', 51539: 'qr_11', 1322: 'qr_10', 23584: 'qr_9', 37114: 'qr_15', 57480: 'qr_14',
      };
      for (const node of choices) {
        for (const [index, effect] of node.variantEffects!.entries()) {
          const id = variants[effect.id] ?? manifest.nodeIcons[node.id]!;
          expect(manifest.variantEffectIcons![effect.id]).toBe(id);
          const params = { manifest, treeVersion: tree.version, node, selectedVariantEffectId: index ? String(effect.id) : effect.id };
          expect(resolveNodeSpriteDrawPlan({ ...params, state: 'allocated' })).toMatchObject({
            icon: slice(manifest.activeIcons[id]!), badge: slice(manifest.questChoiceNumbers![index + 1]!), badgeDiameterScale: 0.72,
          });
          for (const state of ['canAllocate', 'unallocated'] as const) {
            const plan = resolveNodeSpriteDrawPlan({ ...params, state });
            expect(plan?.badge).toBeUndefined();
            expect(plan?.icon).toEqual(slice(manifest.inactiveIcons[manifest.nodeIcons[node.id]!]!));
          }
        }
      }
    });

    it('keeps the base art for unknown or foreign choices and falls back cleanly for unavailable sprites', () => {
      const node = tree.nodes[52660]!;
      const params = { manifest, node, treeVersion: tree.version, state: 'allocated' as const, selectedVariantEffectId: 'unknown' };
      const plan = resolveNodeSpriteDrawPlan(params);
      expect(plan?.icon).toEqual(slice(manifest.activeIcons[manifest.nodeIcons[node.id]!]!));
      expect(plan?.badge).toBeUndefined();
      // Foreign variant effect ID from another quest node (51539 belongs to 52660, not 7855) must not swap 7855's icon.
      const tattooNode = tree.nodes[7855]!;
      const foreignPlan = resolveNodeSpriteDrawPlan({
        manifest,
        node: tattooNode,
        treeVersion: tree.version,
        state: 'allocated',
        selectedVariantEffectId: 51539,
      });
      expect(foreignPlan?.icon).toEqual(slice(manifest.activeIcons[manifest.nodeIcons[tattooNode.id]!]!));
      expect(foreignPlan?.badge).toBeUndefined();
      expect(resolveNodeSpriteDrawPlan({ ...params, replaced: true })).toBeNull();
      expect(resolveNodeSpriteDrawPlan({ ...params, treeVersion: '0_4' })).toBeNull();
      vi.mocked(getCachedArtImage).mockReturnValue(null);
      expect(resolveNodeSpriteDrawPlan(params)).toBeNull();
    });
  });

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

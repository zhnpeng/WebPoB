import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { instantiateUniqueItem, type CompactUniquesPayload } from '@webpob/data';
import { enrichExportedUniques, indexPreviousUniques, luaExportTargets, mergeExportedLuaGems, type RawLuaUniqueEntry } from './exportFromLua.js';
import { readBases } from './exportCraftMods.js';
import { indexExportedLuaGems, resolveExportedLuaGemRecord } from './gemExportIdentity.js';
import { POE2_TARGET_UPSTREAM_COMMIT, resolveLuaCacheDir, runProtectedLuaExport } from './exportGuard.js';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CACHE = resolveLuaCacheDir(ROOT);
const POE2_UNIQUES_FILE = path.join(ROOT, 'apps/web/public/data/poe2-uniques.json');
const POE2_UNIQUES_1_0 = 'cce19dded62c037ef570ebbcb7080dc18adb83cb';
const normal = { en: 'Lightning Bolt', gemId: 'Metadata/Items/Gems/SkillGemLightningBolt', grantedEffectId: 'LightningBoltPlayer', ct: 0.85 };
const breach = { en: 'Lightning Bolt', gemId: 'Metadata/Items/Gems/SkillGemUniqueBreachLightningBolt', grantedEffectId: 'UniqueBreachLightningBoltPlayer', ct: 0.85, cd: 0.5 };
const spark = { en: 'Spark', gemId: 'SkillGemSpark', grantedEffectId: 'SparkPlayer' };
const gems = { LightningBoltPlayer: normal, UniqueBreachLightningBoltPlayer: breach, SparkPlayer: spark };

it('preserves an explicit 100% secondary attack multiplier and splits consecutive description breaks', () => {
  const entry = {
    id: 'poe2_sample', en: "Alchemist's Boon", cat: 'active' as const, color: 'green' as const, tags: [],
    zh: '炼金师的恩典', zhTw: '煉金師恩惠', descZh: '说明', descZhTw: '說明',
    parts: [
      { idx: 1, name: 'Primary', ls: { '1': { am: 180 } } },
      { idx: 2, name: 'Secondary', am: 217, ls: { '1': { am: 180, stZh: ['示例'] } } },
    ],
  };
  const [updated] = mergeExportedLuaGems([entry], {
    AlchemistsBoonPlayer: {
      en: entry.en, sup: 0,
      st: ['30% of recovery from your Flasks is also\\n\\ngranted to Allies in your Presence'],
      statSets: [
        { label: 'Primary', levels: [{ baseMultiplier: 1.8 }] },
        { label: 'Secondary', levels: [{ baseMultiplier: 1 }, {}] },
      ],
    },
  }, 'poe2');
  expect(updated).toMatchObject({
    zh: entry.zh, zhTw: entry.zhTw, descZh: entry.descZh, descZhTw: entry.descZhTw,
    st: ['30% of recovery from your Flasks is also', 'granted to Allies in your Presence'],
    parts: [entry.parts[0], { ...entry.parts[1], ls: { '1': { am: 100, stZh: ['示例'] } } }],
  });
});

it('ships all 14 explicit secondary multiplier overrides', async () => {
  const { gems: catalog } = JSON.parse(await fs.readFile(path.join(ROOT, 'apps/web/public/data/poe2-gems.json'), 'utf8'));
  const rows = [
    ['ascendancytriggerelementalsurge', 'Fire Surge', 7],
    ['ascendancytriggerelementalsurge', 'Lightning Surge', 7],
    ['arcticcyclone', 'Blood-Enhanced', 5],
    ['bloodhunt', 'Explosion', 1],
    ['cyclone', 'Blood-Enhanced', 5],
    ['geminisurge', 'Fire Surge', 7],
    ['oilbarrage', 'Empowered', 1],
    ['primalstrikes', 'Final Strike', 1],
    ['rapidassault', 'Final Strike', 1],
    ['shieldcharge', 'Collision', 5],
    ['tempestbell', 'Shockwave', 15],
    ['vipersbite', 'Serpent', 5],
    ['whirlingslash', 'Whirlwind', 7],
    ['whirlwindlance', 'Whirlwind', 7],
  ] as const;
  for (const [id, part, level] of rows) {
    const gem = catalog.find((g: { id: string }) => g.id === `poe2_${id}`);
    expect(gem.parts.find((p: { name: string }) => p.name === part)?.ls?.[level]?.am, `${id} ${part} ${level}`).toBe(100);
  }
});
const artilleryIdentity = {
  en: 'Artillery Ballista', sup: 0, grantedEffectId: 'ArtilleryBallistaPlayer',
  gemId: 'Metadata/Items/Gems/SkillGemArtilleryBallista', gid: 'Metadata/Items/Gems/SkillGemRipwireBallista',
  variantId: 'ArtilleryBallista', baseTypeName: 'Artillery Ballista',
};
const siegeIdentity = {
  en: 'Siege Ballista', sup: 0, grantedEffectId: 'SiegeBallistaPlayer',
  gemId: 'Metadata/Items/Gems/SkillGemSiegeBallista', gid: 'Metadata/Items/Gems/SkillGemArtilleryBallista',
  variantId: 'SiegeBallista', baseTypeName: 'Siege Ballista',
};

async function readShippedBallistas() {
  const { gems } = JSON.parse(await fs.readFile(path.join(ROOT, 'apps/web/public/data/poe2-gems.json'), 'utf8')) as {
    gems: Parameters<typeof mergeExportedLuaGems>[0];
  };
  return ['poe2_artilleryballista', 'poe2_siegeballista'].map(id => {
    const gem = gems.find(entry => entry.id === id);
    if (!gem) throw new Error(`Missing shipped gem ${id}`);
    return gem;
  });
}

describe('Lua export skill identity', () => {
  it('indexes both same-name skills by identity and excludes ambiguous name fallback', () => {
    const index = indexExportedLuaGems(gems);
    expect(index.byIdentity.get('lightningboltplayer')).toBe(normal);
    expect(index.byIdentity.get('skillgemuniquebreachlightningbolt')).toBe(breach);
    expect(index.duplicateNames).toEqual(new Set(['lightning bolt']));
    expect(index.byUniqueName.has('lightning bolt')).toBe(false);
    expect(index.byUniqueName.get('spark')).toBe(spark);
    expect(resolveExportedLuaGemRecord({ en: 'Lightning Bolt' }, gems)).toBeUndefined();
  });

  it.each([
    [{ altIds: ['LightningBoltPlayer'] }, normal],
    [{ altIds: ['sKiLlGeMuNiQuEbReAcHlIgHtNiNgBoLt'] }, breach],
    [{ grantedEffectId: 'uniquebreachlightningboltplayer' }, breach],
    [{ gemId: 'Metadata/Items/Gems/SkillGemLightningBolt' }, normal],
    [{ gemId: 'SkillGemLightningBolt' }, normal],
  ])('resolves explicit identity before a conflicting display name: %j', (identity, expected) => {
    for (const map of [gems, Object.fromEntries(Object.entries(gems).reverse())]) {
      expect(resolveExportedLuaGemRecord({ ...identity, en: 'Spark' }, map)).toBe(expected);
    }
  });

  it('falls back only to a unique case-insensitive display name', () => {
    expect(resolveExportedLuaGemRecord({ en: ' SPARK ' }, gems)).toBe(spark);
    expect(resolveExportedLuaGemRecord({ en: 'Unknown' }, gems)).toBeUndefined();
    expect(resolveExportedLuaGemRecord({ en: 'Lightning Bolt' }, { LightningBoltPlayer: normal })).toBe(normal);
    expect(resolveExportedLuaGemRecord({ en: 'Lightning Bolt' }, {})).toBeUndefined();
  });

  it('reuses a pure index and rejects ambiguous legacy keys and shared aliases', () => {
    const index = indexExportedLuaGems(gems);
    expect(resolveExportedLuaGemRecord({ altIds: ['UniqueBreachLightningBoltPlayer'] }, index)).toBe(breach);
    const legacy = { 'lightning bolt': normal, UniqueBreachLightningBoltPlayer: breach };
    expect(resolveExportedLuaGemRecord({ id: 'Lightning Bolt', en: 'Lightning Bolt' }, legacy)).toBeUndefined();
    const shared = {
      normal: { ...normal, altIds: ['shared'] },
      breach: { ...breach, altIds: ['shared'] },
    };
    expect(indexExportedLuaGems(shared).byIdentity.has('shared')).toBe(false);
    expect(resolveExportedLuaGemRecord({ altIds: ['shared'], en: 'Lightning Bolt' }, shared)).toBeUndefined();
  });

  it('prioritizes current metadata over secondary aliases and omits stale Lua table keys', () => {
    const artillery = { ...artilleryIdentity, altIds: ['SkillGemSiegeBallista'] };
    const raw = { [artillery.gemId]: artillery, SiegeBallistaPlayer: siegeIdentity };
    const index = indexExportedLuaGems(raw);
    expect(index.byIdentity.get('skillgemartilleryballista')).toBe(siegeIdentity);
    expect(index.byIdentity.has('skillgemsiegeballista')).toBe(false);
    expect(resolveExportedLuaGemRecord({ gid: artillery.gid, altIds: [siegeIdentity.grantedEffectId] }, index)).toBe(artillery);
    expect(resolveExportedLuaGemRecord({ gid: siegeIdentity.gid, altIds: [artillery.grantedEffectId] }, index)).toBe(siegeIdentity);
    expect(resolveExportedLuaGemRecord({ gid: siegeIdentity.gid }, { [artillery.gemId]: artillery })).toBeUndefined();
  });

  it.each([
    ['ArtilleryBallistaPlayer', false],
    ['SiegeBallistaPlayer', false],
    ['ArtilleryBallistaPlayer', true],
    ['SiegeBallistaPlayer', true],
  ] as const)('preserves the shipped %s on partial export (identity stub: %s) and recovers on retry', async (failed, withStub) => {
    const shipped = await readShippedBallistas();
    const healthy = {
      ArtilleryBallistaPlayer: { ...artilleryIdentity, am: 53 },
      SiegeBallistaPlayer: { ...siegeIdentity, am: 88 },
    };
    const degraded: Parameters<typeof mergeExportedLuaGems>[1] = failed === 'ArtilleryBallistaPlayer'
      ? { SiegeBallistaPlayer: healthy.SiegeBallistaPlayer }
      : { ArtilleryBallistaPlayer: healthy.ArtilleryBallistaPlayer };
    if (withStub) {
      const identity = failed === 'ArtilleryBallistaPlayer' ? artilleryIdentity : siegeIdentity;
      const stub = { [failed]: { ...identity, snapshotIncomplete: true } };
      Object.assign(degraded, stub);
      expect(mergeExportedLuaGems([], stub, 'poe2')).toEqual([]);
    }
    const merged = mergeExportedLuaGems(shipped, degraded, 'poe2');
    const failedIndex = failed === 'ArtilleryBallistaPlayer' ? 0 : 1;
    expect(merged).toHaveLength(2);
    expect(merged[failedIndex]).toBe(shipped[failedIndex]);
    expect(merged[1 - failedIndex]?.am).toBe(failedIndex === 0 ? 88 : 53);

    const recovered = mergeExportedLuaGems(merged, healthy, 'poe2');
    expect(recovered).toMatchObject([
      { id: shipped[0]?.id, gid: artilleryIdentity.gid, am: 53 },
      { id: shipped[1]?.id, gid: siegeIdentity.gid, am: 88 },
    ]);
    expect(mergeExportedLuaGems(recovered, healthy, 'poe2')).toEqual(recovered);
  });

  it('allows metadata changes only for the same effect and name with an unowned destination', () => {
    const lua = { ...artilleryIdentity, am: 53 };
    const raw = { ArtilleryBallistaPlayer: lua };
    const entry = {
      id: 'poe2_artilleryballista', en: ' ARTILLERY BALLISTA ', cat: 'active' as const,
      color: 'red' as const, tags: [], gid: lua.gemId, am: 52,
    };
    for (const effectField of ['geid', 'grantedEffectId']) {
      const exact = { ...entry, [effectField]: lua.grantedEffectId.toLowerCase() };
      expect(mergeExportedLuaGems([exact], raw, 'poe2')).toEqual([{ ...exact, gid: lua.gid, am: 53 }]);

      const otherName = { ...exact, en: 'Other Skill' };
      expect(mergeExportedLuaGems([otherName], raw, 'poe2')).toEqual([otherName]);

      const owner = { ...entry, id: 'poe2_other', gid: lua.gid.replace('/Gems/', '/Gem/'), en: 'Other Skill' };
      const merged = mergeExportedLuaGems([exact, owner], raw, 'poe2');
      expect(merged).toHaveLength(2);
      expect(merged[0]).toBe(exact);
    }
    const alias = { ...entry, altIds: [lua.grantedEffectId] };
    expect(mergeExportedLuaGems([alias], raw, 'poe2')).toEqual([alias]);

    const support = { ...entry, id: 'poe2_other', cat: 'support' as const, gid: lua.gid.replace('/Gems/', '/Gem/') };
    expect(mergeExportedLuaGems([support], raw, 'poe2')).toEqual([support]);

    // Support gems whose PoB2 Gems.lua table key (`SkillGem...Support`) differs from their
    // client `g.gameId` (`SupportGem...`) must merge cleanly whether `gid` is exported or omitted.
    const shippedHeft = {
      id: 'poe2_heftsupport', en: 'Heft', cat: 'support' as const, color: 'red' as const,
      tags: ['physical', 'support'], gid: 'Metadata/Items/Gem/SupportGemHeft',
      altIds: ['HeftSupport', 'SkillGemHeftSupport', 'SupportGemHeft', 'SupportHeftPlayer'],
    };
    const freshHeft = {
      en: 'Heft', sup: 1, gemId: 'Metadata/Items/Gems/SkillGemHeftSupport',
      gid: 'Metadata/Items/Gem/SupportGemHeft', grantedEffectId: 'SupportHeftPlayer',
      st: ['30% more Maximum Physical Damage'], reqTypes: ['Hit'],
    };
    const legacyNoGidHeft = {
      en: 'Heft', sup: 1, gemId: 'Metadata/Items/Gems/SkillGemHeftSupport',
      grantedEffectId: 'SupportHeftPlayer', st: ['30% more Maximum Physical Damage'], reqTypes: ['Hit'],
    };
    expect(mergeExportedLuaGems([shippedHeft], { SupportHeftPlayer: freshHeft }, 'poe2')[0]).toMatchObject({
      id: 'poe2_heftsupport', gid: 'Metadata/Items/Gem/SupportGemHeft',
      st: ['30% more Maximum Physical Damage'], reqTypes: ['Hit'],
    });
    expect(mergeExportedLuaGems([shippedHeft], { SupportHeftPlayer: legacyNoGidHeft }, 'poe2')[0]).toMatchObject({
      id: 'poe2_heftsupport', gid: 'Metadata/Items/Gem/SupportGemHeft',
      st: ['30% more Maximum Physical Damage'], reqTypes: ['Hit'],
    });
  });

  it('preserves removed and internal gems while appending distinct playable active identities', () => {
    const legacy = {
      id: 'poe2_bleedsupport', en: 'Bleed I', cat: 'support', color: 'red', tags: ['support'],
      gid: 'Metadata/Items/Gems/SupportGemLacerate', legacyRemoved: true, sdata: { manaMultiplier: 20 },
    } as const;
    const support = { id: 'poe2_impalingsupport', en: 'Impaling Blade', cat: 'support', color: 'white', tags: ['support'] } as const;
    const internal = {
      id: 'poe2_original', en: 'Existing', cat: 'active', color: 'white', tags: ['attack'],
      gid: 'Metadata/Items/Gem/SkillGemOriginal', altIds: ['SkillGemOriginalVariant'], internalOnly: true, zhTw: '舊技能',
    } as const;
    const trigger = {
      sup: 0, en: 'Impaling Blade', gemId: 'Metadata/Items/Gems/SkillGemTriggeredImpalingBladeOnStun',
      grantedEffectId: 'TriggeredImpalingBladeOnStunPlayer', variantId: 'TriggeredImpalingBladeOnStun',
      desc: ' [HeavyStun|Heavy Stun]   the enemy.', tags: ['attack', 'trigger'],
      ut: 1, geid: 'TriggeredImpalingBladeOnStunPlayer', stypes: ['Attack', 'Hit', 'InbuiltTrigger'],
      sdata: { radius: 40 }, ls: { '17': { am: 296 } },
    };
    const raw = {
      bleed: { sup: 1, en: legacy.en, gemId: legacy.gid, tier: 1, sdata: { manaMultiplier: 50 } },
      trigger,
      internal: { sup: 0, en: internal.en, gemId: 'Metadata/Items/Gems/SkillGemOriginal', am: 125 },
      variant: { sup: 0, en: internal.en, gemId: 'Metadata/Items/Gems/SkillGemOriginalVariant', am: 130 },
      template: { sup: 0, en: '{0} Strike', gemId: 'Metadata/Items/Gems/SkillGemTemplate{0}' },
      royale: { sup: 0, en: 'Royale Strike', gemId: 'Metadata/Items/Gems/SkillGemRoyaleStrike' },
      dnt: { sup: 0, en: 'DNT Strike', gemId: 'Metadata/Items/Gems/SkillGemDNTStrike' },
    };
    const existing = [{ ...legacy, tags: [...legacy.tags] }, { ...support, tags: [...support.tags] }, {
      ...internal, tags: [...internal.tags], altIds: [...internal.altIds],
    }];
    const merged = mergeExportedLuaGems(existing, raw, 'poe2');
    expect(merged).toHaveLength(4);
    expect(merged.slice(0, 3)).toEqual([legacy, support, { ...internal, am: 125 }]);
    expect(merged[3]).toMatchObject({
      id: 'poe2_triggeredimpalingbladeonstun', gid: trigger.gemId, geid: trigger.grantedEffectId,
      altIds: [trigger.gemId, 'SkillGemTriggeredImpalingBladeOnStun', trigger.variantId, trigger.grantedEffectId],
      desc: 'Heavy Stun the enemy.', ut: 1, cat: 'active', stypes: trigger.stypes, sdata: trigger.sdata, ls: trigger.ls,
    });
    expect(mergeExportedLuaGems(merged, raw, 'poe2')).toEqual(merged);
    expect(mergeExportedLuaGems(existing, raw, 'poe1')).toHaveLength(3);
  });

  it('authoritatively refreshes Lua-owned Blood Nova parts while leaving curated multi-part gems untouched', () => {
    const gid = 'Metadata/Items/Gems/SkillGemTriggeredBloodNovaFromLifeFlask';
    const nova = {
      idx: 1, name: 'Nova', nameZh: '新星', attack: true, area: true,
      am: 312, bd: { Physical: [10, 20] as [number, number] },
      cmods: [{ n: 'PhysicalMin', t: 'BASE', v: 0.25 }],
      sdata: { radius: 25, fromItem: true },
    };
    const bloodGround = {
      idx: 2, name: 'Blood Ground', nameZhTw: '鮮血地面', attack: true, area: true, hit: false,
      sdata: {
        PhysicalDot: 10.08, cannotBeEvaded: true, cooldown: 4, duration: 8,
        fromItem: true, radius: 16, showAverage: true, storedUses: 1,
      },
      ls: {
        17: {
          am: 110, de: 120, bd: { Physical: [1, 2] as [number, number] },
          sdata: { PhysicalDot: 7, duration: 8 },
          st: ['Keep stat'], stZh: ['保留词条'], stZhTw: ['保留詞條'],
        },
        18: { sdata: { PhysicalDot: 8 } },
      },
      st: ['Old stat'],
      stZhTw: ['舊詞條'],
    };
    const curatedSnipe = {
      id: 'poe2_snipe', en: 'Snipe', gid: 'Metadata/Items/Gems/SkillGemSnipe',
      cat: 'active' as const, color: 'green' as const, tags: ['attack'],
      parts: [{
        idx: 1, name: 'Arrow', attack: true, projectile: true, am: 400,
        cmods: [{ n: 'CanCreateHazards', t: 'FLAG', v: true }],
        sdata: { BaseMultiplier: 4, minChannelTime: 0.3, extraBaseProjectiles: 3, fixedProjectileCount: true },
        ls: { 17: { sdata: { consumeFreezeDamage: 330 } } },
      }],
    };
    const existing = [
      {
        id: 'poe2_triggeredbloodnovafromlifeflask', en: 'Blood Nova', gid,
        cat: 'active' as const, color: 'white' as const, tags: ['attack'],
        parts: [nova, bloodGround],
      },
      curatedSnipe,
    ];

    // 1. Value update replaces Lua-owned parts while preserving display localization and skipping curated parts.
    const updated = {
      sdata: {
        PhysicalDot: 23, cannotBeEvaded: true, cooldown: 4, duration: 8,
        fromItem: true, radius: 16, showAverage: true, storedUses: 1,
      },
      ls: {
        17: { sdata: { PhysicalDot: 16, duration: 8 }, st: ['Keep stat'] },
      },
      st: ['New stat'],
    };
    const [mergedUpdated, mergedCurated] = mergeExportedLuaGems(existing, {
      [gid]: {
        en: 'Blood Nova', sup: 0, gemId: gid,
        statSets: [
          {
            label: 'Nova', baseFlags: { attack: true, area: true },
            am: 314, bd: { Physical: [12, 24] }, cmods: [{ n: 'PhysicalMin', t: 'BASE', v: 0.3 }],
            sdata: { radius: 28, fromItem: true },
          },
          { label: 'Blood Ground', baseFlags: { attack: true, area: true, hit: false }, ...updated },
        ],
      },
      [curatedSnipe.gid]: {
        en: 'Snipe', sup: 0, gemId: curatedSnipe.gid,
        statSets: [{
          label: 'Arrow', am: 1, cmods: [{ n: 'ImpaleChance', t: 'BASE', v: 100 }],
          sdata: { minChannelTime: true, extraBaseProjectiles: 0 },
        }],
      },
    }, 'poe2');
    expect(mergedUpdated?.parts).toEqual([
      {
        idx: 1, name: 'Nova', nameZh: '新星', attack: true, area: true,
        am: 314, bd: { Physical: [12, 24] }, cmods: [{ n: 'PhysicalMin', t: 'BASE', v: 0.3 }],
        sdata: { radius: 28, fromItem: true },
      },
      {
        idx: 2, name: 'Blood Ground', nameZhTw: '鮮血地面', attack: true, area: true, hit: false,
        sdata: updated.sdata,
        st: ['New stat'],
        ls: { 17: { sdata: { PhysicalDot: 16, duration: 8 }, st: ['Keep stat'], stZh: ['保留词条'], stZhTw: ['保留詞條'] } },
      },
    ]);
    // Level 18 omitted from incoming ls is dropped, and changed top-level st clears stale stZhTw.
    expect(mergedUpdated?.parts?.[1]?.ls).not.toHaveProperty('18');
    expect(mergedUpdated?.parts?.[1]).not.toHaveProperty('stZhTw');
    // Pre-existing curated multi-part gem parts remain completely untouched.
    expect(mergedCurated?.parts).toEqual(curatedSnipe.parts);
    expect(bloodGround.sdata.PhysicalDot).toBe(10.08);

    // 2. Upstream deletion clears dropped sdata, cmods, am, bd, st, and ls tables/levels authoritatively.
    const [mergedRemoved] = mergeExportedLuaGems([existing[0]!], {
      [gid]: {
        en: 'Blood Nova', sup: 0, gemId: gid,
        statSets: [
          { label: 'Nova', baseFlags: { attack: true, area: true }, sdata: { fromItem: true } },
          {
            label: 'Blood Ground', baseFlags: { attack: true, area: true, hit: false },
            sdata: { cannotBeEvaded: true, cooldown: 4, duration: 8, fromItem: true, radius: 16, storedUses: 1 },
          },
        ],
      },
    }, 'poe2');
    const removedNova = mergedRemoved?.parts?.find(p => p.name === 'Nova');
    const removedGround = mergedRemoved?.parts?.find(p => p.name === 'Blood Ground');
    expect(removedNova).toEqual({
      idx: 1, name: 'Nova', nameZh: '新星', attack: true, area: true, sdata: { fromItem: true },
    });
    expect(removedNova).not.toHaveProperty('am');
    expect(removedNova).not.toHaveProperty('bd');
    expect(removedNova).not.toHaveProperty('cmods');
    expect(removedNova?.sdata).not.toHaveProperty('radius');
    expect(removedGround).toEqual({
      idx: 2, name: 'Blood Ground', nameZhTw: '鮮血地面', attack: true, area: true, hit: false,
      sdata: { cannotBeEvaded: true, cooldown: 4, duration: 8, fromItem: true, radius: 16, storedUses: 1 },
    });
    expect(removedGround?.sdata).not.toHaveProperty('PhysicalDot');
    expect(removedGround?.sdata).not.toHaveProperty('showAverage');
    expect(removedGround).not.toHaveProperty('ls');
    expect(removedGround).not.toHaveProperty('st');
    expect(removedGround).not.toHaveProperty('stZhTw');

    // 3. Omitting baseFlags clears flags, explicit false flags survive, and empty ls clears cleanly.
    const [mergedClearedLs] = mergeExportedLuaGems([existing[0]!], {
      [gid]: {
        en: 'Blood Nova', sup: 0, gemId: gid,
        statSets: [
          { label: 'Nova', baseFlags: { attack: false, area: false, hit: false }, sdata: { fromItem: true } },
          { label: 'Blood Ground', ls: { 17: {} } },
        ],
      },
    }, 'poe2');
    const flaggedNova = mergedClearedLs?.parts?.find(p => p.name === 'Nova');
    const clearedGround = mergedClearedLs?.parts?.find(p => p.name === 'Blood Ground');
    expect(flaggedNova).toEqual({
      idx: 1, name: 'Nova', nameZh: '新星', attack: false, area: false, hit: false, sdata: { fromItem: true },
    });
    expect(clearedGround).toEqual({ idx: 2, name: 'Blood Ground', nameZhTw: '鮮血地面' });
    expect(clearedGround).not.toHaveProperty('attack');
    expect(clearedGround).not.toHaveProperty('area');
    expect(clearedGround).not.toHaveProperty('hit');
    expect(clearedGround).not.toHaveProperty('sdata');
    expect(clearedGround).not.toHaveProperty('ls');

    // 4. Inserting a new named part before an existing part never copies the displaced part's translations.
    const [mergedInserted] = mergeExportedLuaGems([existing[0]!], {
      [gid]: {
        en: 'Blood Nova', sup: 0, gemId: gid,
        statSets: [
          { label: 'Nova', baseFlags: { attack: true, area: true }, sdata: { fromItem: true } },
          { label: 'New Ground', baseFlags: { area: true }, st: ['Old stat'], sdata: { fromItem: true } },
          { label: 'Blood Ground', baseFlags: { attack: true, area: true, hit: false }, st: ['Old stat'], sdata: { fromItem: true } },
        ],
      },
    }, 'poe2');
    expect(mergedInserted?.parts).toEqual([
      { idx: 1, name: 'Nova', nameZh: '新星', attack: true, area: true, sdata: { fromItem: true } },
      { idx: 2, name: 'New Ground', area: true, st: ['Old stat'], sdata: { fromItem: true } },
      { idx: 3, name: 'Blood Ground', nameZhTw: '鮮血地面', attack: true, area: true, hit: false, st: ['Old stat'], stZhTw: ['舊詞條'], sdata: { fromItem: true } },
    ]);

    // 4b. Inserting a duplicate label with different stats before an existing part preserves the original's translations.
    const localizedGround = { ...bloodGround, nameZh: '鲜血地面', stZh: ['旧词条'] };
    const [mergedDuplicateInsert] = mergeExportedLuaGems([{ ...existing[0]!, parts: [nova, localizedGround] }], {
      [gid]: {
        en: 'Blood Nova', sup: 0, gemId: gid,
        statSets: [
          { label: 'Nova', baseFlags: { attack: true, area: true }, sdata: { fromItem: true } },
          { label: 'Blood Ground', baseFlags: { area: true }, st: ['Different stat'], sdata: { fromItem: true } },
          { label: 'Blood Ground', baseFlags: { attack: true, area: true, hit: false }, st: ['Old stat'], sdata: { fromItem: true } },
        ],
      },
    }, 'poe2');
    expect(mergedDuplicateInsert?.parts).toEqual([
      { idx: 1, name: 'Nova', nameZh: '新星', attack: true, area: true, sdata: { fromItem: true } },
      { idx: 2, name: 'Blood Ground', area: true, st: ['Different stat'], sdata: { fromItem: true } },
      {
        idx: 3, name: 'Blood Ground', nameZh: '鲜血地面', nameZhTw: '鮮血地面',
        attack: true, area: true, hit: false,
        st: ['Old stat'], stZh: ['旧词条'], stZhTw: ['舊詞條'], sdata: { fromItem: true },
      },
    ]);

    // 5. Seeding a new Lua-owned multi-part gem uses the exact same statSet normalization on pass 1 and pass 2,
    //    and recovers cleanly after a partial snapshot failure.
    const seedRaw = {
      [gid]: {
        en: 'Blood Nova', sup: 0, gemId: gid,
        parts: [
          { idx: 1, name: 'Nova', attack: true, area: false, st: [], sdata: { fromItem: true, radius: 16 } },
        ],
        statSets: [
          { label: 'Nova', baseFlags: { attack: true, area: false }, st: [], sdata: { fromItem: true, radius: 42 } },
        ],
      },
    };
    const [seededPass1] = mergeExportedLuaGems([], seedRaw, 'poe2');
    const [seededPass2] = mergeExportedLuaGems([seededPass1!], seedRaw, 'poe2');
    expect(seededPass1?.parts).toEqual([{ idx: 1, name: 'Nova', attack: true, area: false, sdata: { fromItem: true, radius: 42 } }]);
    expect(seededPass1?.parts?.[0]).not.toHaveProperty('st');
    expect(seededPass2).toEqual(seededPass1);

    const degradedRaw = {
      [gid]: {
        en: 'Blood Nova', sup: 0, gemId: gid,
        parts: [{ idx: 1, name: 'Nova', attack: true, sdata: { fromItem: true, radius: 25 } }],
        statSets: [
          { label: 'Nova', baseFlags: { attack: true }, sdata: { fromItem: true, radius: 25 } },
          { label: 'Blood Ground', baseFlags: { area: true, hit: false } },
        ],
      },
    };
    const healthyRaw = {
      [gid]: {
        en: 'Blood Nova', sup: 0, gemId: gid,
        parts: [
          { idx: 1, name: 'Nova', attack: true, sdata: { fromItem: true, radius: 25 } },
          { idx: 2, name: 'Blood Ground', area: true, hit: false, sdata: { fromItem: true, radius: 16, PhysicalDot: 10.08 } },
        ],
        statSets: [
          { label: 'Nova', baseFlags: { attack: true }, sdata: { fromItem: true, radius: 25 } },
          { label: 'Blood Ground', baseFlags: { area: true, hit: false }, sdata: { fromItem: true, radius: 16, PhysicalDot: 10.08 } },
        ],
      },
    };
    const [degradedSeed] = mergeExportedLuaGems([], degradedRaw, 'poe2');
    const [recovered1] = mergeExportedLuaGems([degradedSeed!], healthyRaw, 'poe2');
    const [recovered2] = mergeExportedLuaGems([recovered1!], healthyRaw, 'poe2');
    expect(recovered1?.parts?.[1]?.sdata).toEqual({ fromItem: true, radius: 16, PhysicalDot: 10.08 });
    expect(recovered1).not.toHaveProperty('statSets');
    expect(recovered2).toEqual(recovered1);

    // Also recover cleanly when Lua withholds rec.parts on snapshot failure and only emits statSets.
    const withheldRaw = {
      [gid]: {
        en: 'Blood Nova', sup: 0, gemId: gid,
        statSets: degradedRaw[gid].statSets,
      },
    };
    const [withheldSeed] = mergeExportedLuaGems([], withheldRaw, 'poe2');
    expect(withheldSeed).not.toHaveProperty('parts');
    const [withheldRecovered1] = mergeExportedLuaGems([withheldSeed!], healthyRaw, 'poe2');
    const [withheldRecovered2] = mergeExportedLuaGems([withheldRecovered1!], healthyRaw, 'poe2');
    expect(withheldRecovered1?.parts?.[1]?.sdata).toEqual({ fromItem: true, radius: 16, PhysicalDot: 10.08 });
    expect(withheldRecovered1).not.toHaveProperty('statSets');
    expect(withheldRecovered2).toEqual(withheldRecovered1);

    // 6. Dropping multi-part statSets/parts clears parts completely.
    const [mergedSinglePart] = mergeExportedLuaGems([existing[0]!], {
      [gid]: { en: 'Blood Nova', sup: 0, gemId: gid, am: 312 },
    }, 'poe2');
    expect(mergedSinglePart).not.toHaveProperty('parts');
  });

  it('preserves explicit unique socket layouts through unique enrichment and instantiation', async () => {
    const rawUniques = JSON.parse(await fs.readFile(path.join(ROOT, 'apps/web/public/data/poe2-uniques.json'), 'utf8')) as {
      uniques: RawLuaUniqueEntry[];
    };
    const expectedLayouts = rawUniques.uniques.filter(u => u.sk).map(u => [u.en, u.sk] as const);
    expect(expectedLayouts.length).toBeGreaterThanOrEqual(9);
    const { enrichedUniques } = enrichExportedUniques(rawUniques.uniques, new Map(), new Map());
    const afterLayouts = enrichedUniques.filter(u => u.sk).map(u => [u.en, u.sk] as const);
    expect(afterLayouts).toEqual(expectedLayouts);
    const runeseeker = enrichedUniques.find(u => u.en === "Runeseeker's Call");
    expect(runeseeker?.sk).toBe('S S S S S');
    const instantiated = instantiateUniqueItem('poe2', runeseeker!);
    expect(instantiated.sockets).toBe('S S S S S');
    expect(instantiated.socketCount).toBe(5);
    expect(instantiated.rawText).toContain('Sockets: S S S S S');
  });
});

describe('PoE 2 unique catalog enrichment', () => {
  it('isolates raw metadata-keyed bases from the enriched viewer catalog', () => {
    expect(luaExportTargets('poe2', 'cache', 'public').bases).toBe(path.join('cache', 'poe2-bases-lua.json'));
    expect(luaExportTargets('poe1', 'cache', 'public').bases).toBe(path.join('public', 'poe1-bases.json'));
  });

  it('preserves every base, variant, jewel restriction, locale hint and generated item offline', async () => {
    const { uniques } = JSON.parse(await fs.readFile(POE2_UNIQUES_FILE, 'utf8')) as CompactUniquesPayload;
    const special = new Set([
      'From Nothing', 'Against the Darkness', 'Prism of Belief', 'Megalomaniac', 'Flesh Crucible', 'Heart of the Well',
      'Grip of Kulemak',
    ]);
    const raw = uniques
      .filter(u => !special.has(u.en) && !(u.en === 'Pragmatism' && u.b === 'Explorer Armour'))
      .map(({ en, b, s, sk, i, e }) => ({ en, b, s, sk, i, e }))
      .reverse();
    const previous = indexPreviousUniques(uniques);
    const { enrichedUniques, zhUniqueHits } = enrichExportedUniques(raw, new Map(), previous);
    expect(enrichedUniques.filter(u => u.en === 'Grand Spectrum').map(u => [u.b, u.bz, u.bzTw])).toEqual([
      ['Ruby', '红玉', '紅玉'], ['Emerald', '翡翠', '翠綠'], ['Sapphire', '蓝玉', '藍玉'],
    ]);
    expect(enrichedUniques.filter(u => u.en === 'Pragmatism').map(u => [u.b, u.zhTw])).toEqual([
      ['Maji Platemail', '務實主義'], ['Explorer Armour', undefined],
    ]);
    expect(enrichedUniques.filter(u => special.has(u.en))).toHaveLength(special.size);
    expect(enrichedUniques.filter(u => u.variants?.[0]?.id.startsWith('variant-'))).toHaveLength(106);
    expect(enrichedUniques.filter(u => u.variants && !u.variants[0]?.id.startsWith('variant-'))).toHaveLength(12);
    expect(enrichedUniques.find(u => u.en === "Pale Sovereign's Demand")).toMatchObject({
      limit: 1, corrupted: false, zhTw: '蒼白君主的號令', bzTw: '寶鑽',
    });
    expect(zhUniqueHits).toBe(uniques.length);
    expect(enrichedUniques).toEqual(uniques);
  });

  it('refreshes modifiers while keeping curated names and retiring only confirmed replacements', () => {
    const old = {
      en: 'Test', b: 'Ruby', s: 'Jewel', zh: '测试', zhTw: '測試', bz: '红玉', bzTw: '紅玉',
      limit: 1, corrupted: true, variants: [{ id: '1', en: 'First', e: ['Old effect'] }],
      i: ['Old implicit'], e: ['Old effect'], sk: 'S S',
    };
    const previous = indexPreviousUniques([
      old,
      { en: 'Infernoclasp', b: 'Plate Belt', s: 'Belt', e: [] },
      { en: 'Midnight Braid', b: 'Rawhide Belt', s: 'Belt', e: [] },
      { en: 'Kingsguard', b: 'Full Plate', s: 'Body Armour', e: [] },
    ]);
    const fresh = { en: 'Test', b: 'Ruby', s: 'Jewel', e: ['New effect'] };
    const belt = { en: 'Molten Tenet', b: 'Plate Belt', s: 'Belt', e: ['New implicit split'], i: ['+160 to Armour'] };
    const braid = { en: 'Midnight Braid', b: 'Linen Belt', s: 'Belt', e: [] };
    const dict = new Map([['Test', '其他'], ['Ruby', '其他底材'], ['Molten Tenet', '熔火信条']]);
    const { enrichedUniques } = enrichExportedUniques([fresh, belt, braid], dict, previous);
    expect(enrichedUniques.map(u => u.en)).toEqual(['Test', 'Kingsguard', 'Molten Tenet', 'Midnight Braid']);
    expect(enrichedUniques[0]).toEqual({
      ...fresh, zh: old.zh, zhTw: old.zhTw, bz: old.bz, bzTw: old.bzTw,
      limit: 1, corrupted: true, variants: old.variants,
    });
    expect(enrichedUniques[2]).toEqual({ ...belt, zh: '熔火信条' });
    expect(enrichedUniques[3]).toEqual(braid);
    expect(previous.get('Test||Ruby')?.e).toEqual(['Old effect']);
    // An older category list must not resurrect a renamed item alongside its replacement.
    const legacy = previous.get('Infernoclasp||Plate Belt')!;
    expect(enrichExportedUniques([legacy], dict, indexPreviousUniques([belt])).enrichedUniques).toEqual([belt]);
    expect(enrichExportedUniques([fresh], dict, previous, 'poe1').enrichedUniques).toEqual([
      { ...fresh, zh: '其他', bz: '其他底材' },
    ]);
  });
});

async function archivePoe2(dir: string, commit: string) {
  const archive = path.join(dir, 'upstream.tar');
  await execFileAsync('git', ['archive', '--format=tar', `--output=${archive}`, commit, 'src', 'runtime'], {
    cwd: path.join(CACHE, 'upstream-pob2'),
  });
  await execFileAsync('tar', ['-xf', archive, '-C', dir]);
  await fs.unlink(archive);
}

// With live tests enabled, partial or broken upstream caches fail loudly.
describe.skipIf(process.env.WEBPOB_LIVE_LUAJIT !== '1' || !existsSync(CACHE))('real LuaJIT deterministic skill identity', () => {
  it('exports a Siege Ballista identity stub when its primary level 20 snapshot fails and recovers on retry', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webpob-ballista-snapshot-'));
    try {
      await archivePoe2(dir, POE2_UNIQUES_1_0);
      const upstreamSrc = path.join(dir, 'src');
      const headlessPath = path.join(upstreamSrc, 'HeadlessWrapper.lua');
      const originalHeadless = await fs.readFile(headlessPath, 'utf8');
      const targetPaths = luaExportTargets('poe2', path.join(dir, 'cache'), path.join(dir, 'public'));
      const options = {
        game: 'poe2' as const, luajitBin: path.join(CACHE, 'luajit-src/src/luajit'),
        luaScript: path.join(ROOT, 'scripts/sync-data/lua/export_pob_data.lua'),
        upstreamSrc, clibsDir: path.join(CACHE, 'clibs'), targetPaths,
        validation: { requireExactGemKeyCount: true },
      };
      await fs.writeFile(headlessPath, originalHeadless + `
local originalBuild = calcLib.buildSkillInstanceStats
calcLib.buildSkillInstanceStats = function(config, effect, statSet, ...)
  if config.level == 20 and effect.name == "Siege Ballista" then
    error("simulated primary snapshot failure")
  end
  return originalBuild(config, effect, statSet, ...)
end
`);
      const degradedResult = await runProtectedLuaExport(options);
      const { gems: degradedGems } = JSON.parse(await fs.readFile(targetPaths.gems, 'utf8'));
      expect(degradedGems.ArtilleryBallistaPlayer).toMatchObject(artilleryIdentity);
      expect(degradedGems.SiegeBallistaPlayer).toEqual({ ...siegeIdentity, snapshotIncomplete: true });
      const shipped = await readShippedBallistas();
      const degraded = mergeExportedLuaGems(shipped, {
        ArtilleryBallistaPlayer: degradedGems.ArtilleryBallistaPlayer,
        SiegeBallistaPlayer: degradedGems.SiegeBallistaPlayer,
      }, 'poe2');
      expect(degraded).toHaveLength(2);
      expect(degraded[0]).toMatchObject({ gid: artilleryIdentity.gid, mc: degradedGems.ArtilleryBallistaPlayer.mc });
      expect(degraded[1]).toBe(shipped[1]);

      await fs.writeFile(headlessPath, originalHeadless);
      const healthyResult = await runProtectedLuaExport(options);
      const { gems: healthyGems } = JSON.parse(await fs.readFile(targetPaths.gems, 'utf8'));
      expect(healthyResult.counts.gems).toBe(degradedResult.counts.gems);
      const { ArtilleryBallistaPlayer, SiegeBallistaPlayer } = healthyGems;
      expect(ArtilleryBallistaPlayer).toMatchObject({ ...artilleryIdentity, mc: expect.any(Number) });
      expect(SiegeBallistaPlayer).toMatchObject({ ...siegeIdentity, mc: expect.any(Number) });
      expect(SiegeBallistaPlayer).not.toHaveProperty('snapshotIncomplete');
      const healthy = { ArtilleryBallistaPlayer, SiegeBallistaPlayer };
      const recovered = mergeExportedLuaGems(degraded, healthy, 'poe2');
      expect(recovered).toEqual(mergeExportedLuaGems(shipped, healthy, 'poe2'));
      expect(recovered).toMatchObject([
        { gid: artilleryIdentity.gid, am: shipped[0]?.am, mc: ArtilleryBallistaPlayer.mc },
        { gid: siegeIdentity.gid, am: shipped[1]?.am, mc: SiegeBallistaPlayer.mc,
          additionalGrantedEffectIds: ['SiegeBallistaProjectilePlayer'] },
      ]);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('reproduces the shipped 1.0 unique catalog after a fresh Lua export', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webpob-unique-identity-'));
    try {
      await archivePoe2(dir, POE2_UNIQUES_1_0);
      const targetPaths = luaExportTargets('poe2', path.join(dir, 'cache'), path.join(dir, 'public'));
      const bases = await readBases(path.join(dir, 'src/Data'), 'poe2');
      expect(bases.get('Wrapped Quarterstaff')).toMatchObject({ type: 'Quarterstaff', subType: 'Warstaff' });
      expect(bases.get('Basket Trap')).toMatchObject({ type: 'Trap', socketLimit: 4 });
      expect(bases.get('Runemastered Deified Crest Shield')).toMatchObject({ type: 'Crest Shield', subType: 'Armour/Energy Shield' });
      await runProtectedLuaExport({
        game: 'poe2', luajitBin: path.join(CACHE, 'luajit-src/src/luajit'),
        luaScript: path.join(ROOT, 'scripts/sync-data/lua/export_pob_data.lua'),
        upstreamSrc: path.join(dir, 'src'), clibsDir: path.join(CACHE, 'clibs'), targetPaths,
        validation: { requireExactGemKeyCount: true },
      });
      const raw = JSON.parse(await fs.readFile(targetPaths.uniques, 'utf8')) as CompactUniquesPayload;
      expect(raw.uniques.filter(u => u.en === 'Grand Spectrum').map(u => u.b)).toEqual(['Ruby', 'Emerald', 'Sapphire']);
      expect(raw.uniques.find(u => u.en === "Olroth's Resolve")?.e).toEqual([
        '125% increased Charges per use',
        'Lose 50% of current Runic Ward when Effect ends to gain 200% of that amount as Guard for 10 seconds',
      ]);
      expect(raw.uniques.find(u => u.en === "Viper's Pledge")?.i).toEqual([
        'Grants Skill: Level 10 Blood Sacrifice',
        'Ambushing Hits with this Weapon inflict Corrupted Blood on Hit equal to 29% of Damage dealt',
      ]);
      const shipped = await fs.readFile(POE2_UNIQUES_FILE, 'utf8');
      const catalog = JSON.parse(shipped) as CompactUniquesPayload;
      const { enrichedUniques } = enrichExportedUniques(raw.uniques, new Map(), indexPreviousUniques(catalog.uniques));
      expect(enrichedUniques).toHaveLength(510);
      expect(enrichedUniques).toEqual(catalog.uniques);
      const exported = JSON.stringify({ game: 'poe2', count: enrichedUniques.length, uniques: enrichedUniques });
      expect(exported === shipped, 'repeat sync must preserve the manifest hash').toBe(true);

      const rawGems = JSON.parse(await fs.readFile(targetPaths.gems, 'utf8')) as {
        gems: Parameters<typeof mergeExportedLuaGems>[1];
      };
      expect(rawGems.gems.SupportHeftPlayer).toMatchObject({
        en: 'Heft', sup: 1, gid: 'Metadata/Items/Gem/SupportGemHeft',
      });
      const shippedGems = JSON.parse(await fs.readFile(path.join(ROOT, 'apps/web/public/data/poe2-gems.json'), 'utf8')).gems;
      const clearedSupports = shippedGems.map((gem: { id: string; cat: string; reqTypes?: string[] }) =>
        gem.id === 'poe2_heftsupport' ? { ...gem, reqTypes: [] } : gem,
      );
      const mergedCatalog = mergeExportedLuaGems(clearedSupports, rawGems.gems, 'poe2');
      expect(mergedCatalog).toHaveLength(shippedGems.length);
      expect(mergedCatalog.find(g => g.id === 'poe2_heftsupport')?.reqTypes).toEqual(['Hit']);
      expect(mergedCatalog.map(g => [g.id, g.gid])).toEqual(
        shippedGems.map((g: { id: string; gid?: string }) => [g.id, g.gid]),
      );
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('exports both Lightning Bolt IDs and exact unique counts on four consecutive runs', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webpob-gem-identity-'));
    try {
      await archivePoe2(dir, POE2_TARGET_UPSTREAM_COMMIT);
      const targetPaths = { bases: path.join(dir, 'bases.json'), gems: path.join(dir, 'gems.json'), uniques: path.join(dir, 'uniques.json') };
      const catalog = JSON.parse(await fs.readFile(path.join(ROOT, 'apps/web/public/data/poe2-gems.json'), 'utf8'));
      let expectedKeys: string[] | undefined;
      let expectedPair: unknown;
      for (let run = 1; run <= 4; run++) {
        const result = await runProtectedLuaExport({
          game: 'poe2', luajitBin: path.join(CACHE, 'luajit-src/src/luajit'),
          luaScript: path.join(ROOT, 'scripts/sync-data/lua/export_pob_data.lua'),
          upstreamSrc: path.join(dir, 'src'), clibsDir: path.join(CACHE, 'clibs'), targetPaths,
          validation: { requireExactGemKeyCount: true },
        });
        const payload = JSON.parse(await fs.readFile(targetPaths.gems, 'utf8'));
        const keys = Object.keys(payload.gems);
        expect(keys).toHaveLength(payload.count);
        expect(result.counts.gems).toBe(payload.count);
        expect(payload.gems.LightningBoltPlayer).toMatchObject(normal);
        expect(payload.gems.LightningBoltPlayer).not.toHaveProperty('cd');
        expect(payload.gems.UniqueBreachLightningBoltPlayer).toMatchObject(breach);
        const pair = [payload.gems.LightningBoltPlayer, payload.gems.UniqueBreachLightningBoltPlayer];
        for (const [offset, id] of ['poe2_lightningbolt', 'poe2_uniquebreachlightningbolt'].entries()) {
          const committed = catalog.gems.find((gem: { id: string }) => gem.id === id);
          expect(pair[offset].ct).toBe(committed.ct);
          expect(pair[offset].cc).toBe(committed.cc);
          expect(pair[offset].bd).toEqual(committed.bd);
          expect(pair[offset].cd).toBe(committed.cd);
          for (const [level, snapshot] of Object.entries(pair[offset].ls) as Array<[string, { bd: unknown }]>) {
            expect(snapshot.bd, `${id} level ${level}`).toEqual(committed.ls[level]?.bd);
          }
        }
        if (expectedKeys) {
          expect(keys).toEqual(expectedKeys);
          expect(pair).toEqual(expectedPair);
        } else { expectedKeys = keys; expectedPair = pair; }
        if (run === 1) {
          const uniquesPayload = JSON.parse(await fs.readFile(targetPaths.uniques, 'utf8')) as {
            uniques: RawLuaUniqueEntry[];
          };
          const { enrichedUniques } = enrichExportedUniques(uniquesPayload.uniques, new Map(), new Map());
          const exportedSockets = new Map(enrichedUniques.filter(u => u.sk).map(u => [u.en, u.sk]));
          expect(exportedSockets.get("Runeseeker's Call")).toBe('S S S S S');
          for (const name of [
            "Runeseeker's Call",
            'Darkness Enthroned',
            "Atziri's Splendour",
            'Morior Invictus',
            'Tabula Rasa',
            "Serle's Grit",
            "Eshtera's Path",
            "Safrin's Resolve",
            "Zaida's Longevity",
          ]) {
            expect(exportedSockets.get(name), name).toBeTruthy();
          }
          const runeseeker = enrichedUniques.find(u => u.en === "Runeseeker's Call")!;
          const item = instantiateUniqueItem('poe2', runeseeker);
          expect(item.sockets).toBe('S S S S S');
          expect(item.socketCount).toBe(5);
        }
        console.info(`Lua identity run ${run}/4: keys=count=${keys.length}; normal cd=absent; unique cd=${pair[1].cd}`);
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it('preserves explicit false attack/delivery flags in Lua parts and withholds incomplete parts on snapshot error', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webpob-lua-part-flags-'));
    try {
      await archivePoe2(dir, POE2_UNIQUES_1_0);
      const srcDir = path.join(dir, 'src');
      const headlessPath = path.join(srcDir, 'HeadlessWrapper.lua');
      const originalHeadless = await fs.readFile(headlessPath, 'utf8');

      // 1. Explicit false flags across all 6 part flags (including attack=false) survive Lua JSON serialization.
      await fs.writeFile(headlessPath, originalHeadless + `
for _, gem in pairs(data.gems) do
  if gem.grantedEffectId == "TriggeredBloodNovaFromLifeFlaskPlayer" then
    for _, part in ipairs(gem.grantedEffect.statSets) do
      if part.label == "Blood Ground" then
        part.baseFlags = { attack = false, spell = false, melee = false, area = false, projectile = false, hit = false }
      end
    end
  end
end
`, 'utf8');
      const targetPaths = { bases: path.join(dir, 'bases.json'), gems: path.join(dir, 'gems.json'), uniques: path.join(dir, 'uniques.json') };
      await runProtectedLuaExport({
        game: 'poe2', luajitBin: path.join(CACHE, 'luajit-src/src/luajit'),
        luaScript: path.join(ROOT, 'scripts/sync-data/lua/export_pob_data.lua'),
        upstreamSrc: srcDir, clibsDir: path.join(CACHE, 'clibs'), targetPaths,
        validation: { requireExactGemKeyCount: true },
      });
      const falsePayload = JSON.parse(await fs.readFile(targetPaths.gems, 'utf8'));
      const falseGround = falsePayload.gems.TriggeredBloodNovaFromLifeFlaskPlayer.parts.find((p: { name: string }) => p.name === 'Blood Ground');
      expect(falseGround).toMatchObject({
        attack: false, spell: false, melee: false, area: false, projectile: false, hit: false,
      });

      // 2. When a part snapshot evaluation fails, Lua withholds incomplete parts so a healthy merge recovers cleanly.
      await fs.writeFile(headlessPath, originalHeadless + `
local origBuild = calcLib.buildSkillInstanceStats
calcLib.buildSkillInstanceStats = function(config, effect, statSet)
  if effect and effect.name == "Blood Nova" and statSet and statSet.label == "Blood Ground" then
    error("simulated snapshot failure")
  end
  return origBuild(config, effect, statSet)
end
`, 'utf8');
      await runProtectedLuaExport({
        game: 'poe2', luajitBin: path.join(CACHE, 'luajit-src/src/luajit'),
        luaScript: path.join(ROOT, 'scripts/sync-data/lua/export_pob_data.lua'),
        upstreamSrc: srcDir, clibsDir: path.join(CACHE, 'clibs'), targetPaths,
        validation: { requireExactGemKeyCount: true },
      });
      const degradedPayload = JSON.parse(await fs.readFile(targetPaths.gems, 'utf8'));
      const degradedRecord = degradedPayload.gems.TriggeredBloodNovaFromLifeFlaskPlayer;
      expect(degradedRecord.parts).toBeUndefined();
      expect(degradedRecord.partsIncomplete).toBe(true);

      // 2a. Empty-catalog seeding withholds broken parts/statSets and recovers cleanly on healthy export.
      const [seeded] = mergeExportedLuaGems([], { TriggeredBloodNovaFromLifeFlaskPlayer: degradedRecord }, 'poe2');
      expect(seeded?.parts).toBeUndefined();
      expect(seeded).not.toHaveProperty('statSets');
      expect(seeded).not.toHaveProperty('partsIncomplete');
      const healthyRecord = falsePayload.gems.TriggeredBloodNovaFromLifeFlaskPlayer;
      const [recovered] = mergeExportedLuaGems([seeded!], { TriggeredBloodNovaFromLifeFlaskPlayer: healthyRecord }, 'poe2');
      expect(recovered?.parts?.find(p => p.name === 'Blood Ground')?.sdata?.radius).toBe(16);
      expect(recovered?.parts?.find(p => p.name === 'Blood Ground')?.sdata?.PhysicalDot).toBe(10.08);
      expect(recovered).not.toHaveProperty('statSets');

      // 2b. Existing checked-in Blood Nova + localized stZh/stZhTw fixture retain evaluated parts on degraded export.
      const shippedCatalog = JSON.parse(await fs.readFile(path.join(ROOT, 'apps/web/public/data/poe2-gems.json'), 'utf8'));
      const shippedBloodNova = shippedCatalog.gems.find((g: { id: string }) => g.id === 'poe2_triggeredbloodnovafromlifeflask');
      const [degradedExisting] = mergeExportedLuaGems([shippedBloodNova], { TriggeredBloodNovaFromLifeFlaskPlayer: degradedRecord }, 'poe2');
      expect(degradedExisting?.parts).toEqual(shippedBloodNova.parts);
      expect(degradedExisting).not.toHaveProperty('partsIncomplete');

      const localizedBloodNova = structuredClone(shippedBloodNova);
      const locGround = localizedBloodNova.parts.find((p: { name: string }) => p.name === 'Blood Ground');
      locGround.st = ["Your Hits can't be Evaded"];
      locGround.stZh = ['你的击中无法被闪避'];
      locGround.stZhTw = ['你的擊中無法被閃避'];
      const [degradedLocalized] = mergeExportedLuaGems([localizedBloodNova], { TriggeredBloodNovaFromLifeFlaskPlayer: degradedRecord }, 'poe2');
      expect(degradedLocalized?.parts).toEqual(localizedBloodNova.parts);
      const [recoveredLocalized] = mergeExportedLuaGems([degradedLocalized!], { TriggeredBloodNovaFromLifeFlaskPlayer: healthyRecord }, 'poe2');
      const recoveredGround = recoveredLocalized?.parts?.find(p => p.name === 'Blood Ground');
      expect(recoveredGround?.sdata?.PhysicalDot).toBe(10.08);
      expect(recoveredGround?.sdata?.radius).toBe(16);
      expect(recoveredGround?.stZh).toEqual(['你的击中无法被闪避']);
      expect(recoveredGround?.stZhTw).toEqual(['你的擊中無法被閃避']);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it.each(['itemBases', 'gems', 'uniques'])('aborts before touching output files when headless initialization lacks %s', async (missing) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webpob-headless-empty-'));
    try {
      await fs.writeFile(path.join(dir, 'HeadlessWrapper.lua'), `data = { itemBases = { ok = {} }, gems = { ok = {} }, uniques = { ok = {} } }; data.${missing} = {}`);
      const outputs = ['bases.json', 'gems.json', 'uniques.json'].map(name => path.join(dir, name));
      for (const output of outputs) await fs.writeFile(output, 'sentinel');
      await expect(execFileAsync(path.join(CACHE, 'luajit-src/src/luajit'), [
        path.join(ROOT, 'scripts/sync-data/lua/export_pob_data.lua'), 'poe2', ...outputs,
      ], { cwd: dir })).rejects.toThrow(`HeadlessWrapper failed to initialize data.${missing}`);
      for (const output of outputs) expect(await fs.readFile(output, 'utf8')).toBe('sentinel');
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });
});

import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ModFlag,
  type Build,
  type GemInstance,
  type Item,
  type SkillGroup,
} from '@webpob/core';
import {
  createEmptyBuild,
  getGemById,
  registerBaseItems,
  registerGemsData,
  type CompactGemsPayload,
} from '@webpob/data';
import { evaluateAurasAndWatchersEye } from '../reservationRuntime.js';
import { computeGroupOffence } from '../calcOffence.js';
import { calculateBuild } from '../engine.js';
import { resolveActiveMinionCount } from '../minionOffenceEngine.js';
import { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { getPoe2SecondaryGrantedEffect, resolveActiveSkillPartAndStats } from '../multiPartAndMetaRuntime.js';
import { enumerateGroupActiveSkills, resolvePoe2SupportGrantedEffects } from './poe2SupportGrantedSkills.js';

beforeAll(() => {
  const poe2Gems: CompactGemsPayload = JSON.parse(
    readFileSync(new URL('../../../../apps/web/public/data/poe2-gems.json', import.meta.url), 'utf8'),
  );
  registerGemsData('poe2', poe2Gems);
  registerBaseItems(
    JSON.parse(
      readFileSync(new URL('../../../../apps/web/public/data/poe2-bases.json', import.meta.url), 'utf8'),
    ),
  );
});

const lookup = (id: string) => getGemById('poe2', id);

function makeWeapon(
  weaponType: NonNullable<Item['weaponStats']>['weaponType'],
  opts: Partial<NonNullable<Item['weaponStats']>> = {},
): Item {
  return {
    id: `w_${weaponType.toLowerCase().replace(/\s+/g, '_')}`,
    name: `Synthetic ${weaponType}`,
    baseName: `Synthetic ${weaponType}`,
    rarity: 'NORMAL',
    slotType: 'Weapon 1',
    quality: 0,
    implicits: [],
    explicits: [],
    weaponStats: {
      weaponType,
      physicalMin: 100,
      physicalMax: 200,
      critChance: 10,
      attacksPerSecond: 1.5,
      twoHanded: weaponType === 'Crossbow' || weaponType === 'Bow' || weaponType === 'Quarterstaff',
      ...opts,
    },
  };
}

function makeBuild(
  gems: GemInstance[],
  opts: {
    weapon?: Item;
    customMods?: string;
    mainActiveSkillIndex?: number;
    skillPart?: number;
  } = {},
): Build {
  const b = createEmptyBuild('poe2');
  b.level = 90;
  b.tree.allocatedNodeIds = [];
  if (opts.weapon) {
    b.items = { [opts.weapon.id]: opts.weapon };
    b.equipped = { 'Weapon 1': opts.weapon.id };
  }
  b.skills = [
    {
      id: 'main',
      label: 'Main',
      enabled: true,
      ...(opts.mainActiveSkillIndex !== undefined ? { mainActiveSkillIndex: opts.mainActiveSkillIndex } : {}),
      ...(opts.skillPart !== undefined ? { skillPart: opts.skillPart, statSetIndex: opts.skillPart } : {}),
      gems,
    },
  ];
  b.mainSkillGroupId = 'main';
  Object.assign(b.config, {
    enemyIsBoss: 'None',
    enemyLevel: 1,
    enemyArmour: 0,
    enemyEvasion: 0,
    enemyFireResist: 0,
    enemyColdResist: 0,
    enemyLightningResist: 0,
    enemyChaosResist: 0,
    enemyShocked: false,
    shockValue: 0,
    customMods: opts.customMods ?? "Your hits can't be Evaded\nNever deal Critical Hits",
  });
  return b;
}

const gemInst = (gemId: string, extra: Partial<GemInstance> = {}): GemInstance => ({
  instanceId: `g_${gemId}`,
  gemId,
  level: 20,
  quality: 0,
  enabled: true,
  ...extra,
});

function evalGroupDirect(build: Build) {
  const playerDb = new ModDB();
  playerDb.setCondition('Hit', true);
  if (build.config.customMods) {
    for (const line of build.config.customMods.split('\n')) {
      const trimmed = line.trim();
      if (trimmed) playerDb.addMods(parseModLine(trimmed, 'Custom', { game: 'poe2' }));
    }
  }
  return computeGroupOffence(
    build,
    { playerDb, enemyDb: new ModDB(), minionDb: new ModDB() },
    calculateBuild(build).defence,
    build.skills[0],
  );
}

describe('PoB2 Upstream Sync #2750 & #2872 Mechanics', () => {
  describe('1. Per-part baseFlags isolation (Charged Slash 3x3 matrix + Falling Thunder)', () => {
    const sword = makeWeapon('Sword', { twoHanded: false });

    it('isolates Melee / Area / Projectile damage modifiers across all 3 Charged Slash parts', () => {
      const mods = {
        melee: "Your hits can't be Evaded\nNever deal Critical Hits\n100% increased Melee Damage",
        area: "Your hits can't be Evaded\nNever deal Critical Hits\n100% increased Area Damage",
        projectile: "Your hits can't be Evaded\nNever deal Critical Hits\n100% increased Projectile Damage",
      } as const;
      const baseMods = "Your hits can't be Evaded\nNever deal Critical Hits";

      const avg = (skillPart: number, customMods: string) =>
        calculateBuild(
          makeBuild([gemInst('poe2_chargedslash', { skillPart, statSetIndex: skillPart })], {
            weapon: sword,
            skillPart,
            customMods,
          }),
        ).offence.averageHit;

      // Part 1: Base (attack, melee, area — NOT projectile)
      const p1Base = avg(1, baseMods);
      expect(p1Base).toBeGreaterThan(0);
      expect(Math.abs(avg(1, mods.melee) - p1Base * 2)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(avg(1, mods.area) - p1Base * 2)).toBeLessThanOrEqual(0.5);
      expect(avg(1, mods.projectile)).toBeCloseTo(p1Base, 1);

      // Part 2: Readied Spin (attack, melee, area — NOT projectile)
      const p2Base = avg(2, baseMods);
      expect(p2Base).toBeGreaterThan(0);
      expect(Math.abs(avg(2, mods.melee) - p2Base * 2)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(avg(2, mods.area) - p2Base * 2)).toBeLessThanOrEqual(0.5);
      expect(avg(2, mods.projectile)).toBeCloseTo(p2Base, 1);

      // Part 3: Projectiles (attack, projectile — NOT melee, NOT area)
      const p3Base = avg(3, baseMods);
      expect(p3Base).toBeGreaterThan(0);
      expect(avg(3, mods.melee)).toBeCloseTo(p3Base, 1);
      expect(avg(3, mods.area)).toBeCloseTo(p3Base, 1);
      expect(Math.abs(avg(3, mods.projectile) - p3Base * 2)).toBeLessThanOrEqual(0.5);
    });

    it('keeps Falling Thunder Melee vs Projectile part flags strictly separated', () => {
      const staff = makeWeapon('Quarterstaff', { twoHanded: true });
      const baseMods = "Your hits can't be Evaded\nNever deal Critical Hits";
      const avg = (skillPart: number, extra = '') =>
        calculateBuild(
          makeBuild([gemInst('poe2_fallingthunder', { skillPart, statSetIndex: skillPart })], {
            weapon: staff,
            skillPart,
            customMods: extra ? `${baseMods}\n${extra}` : baseMods,
          }),
        ).offence.averageHit;

      const p1 = avg(1);
      expect(avg(1, '100% increased Melee Damage')).toBeCloseTo(p1 * 2, 1);
      expect(avg(1, '100% increased Area Damage')).toBeCloseTo(p1 * 2, 1);
      expect(avg(1, '100% increased Projectile Damage')).toBeCloseTo(p1, 1);

      const p2 = avg(2);
      expect(avg(2, '100% increased Melee Damage')).toBeCloseTo(p2, 1);
      expect(avg(2, '100% increased Area Damage')).toBeCloseTo(p2, 1);
      expect(avg(2, '100% increased Projectile Damage')).toBeCloseTo(p2 * 2, 1);
    });
  });

  describe('2. Spear of Solaris 3 parts & fakeHit trigger gating', () => {
    const spear = makeWeapon('Spear', {
      twoHanded: false,
      elementalDamage: { Fire: [80, 120] },
      critChance: 10,
    });

    it('computes hit DPS & trigger rates on Impact and Pulse, but zeroes hit/trigger rates while keeping Ignite DPS on Ignited Ground', () => {
      const partOut = (skillPart: number) => {
        const b = makeBuild([gemInst('poe2_spearofsolaris', { skillPart, statSetIndex: skillPart })], {
          weapon: spear,
          skillPart,
          customMods: "Your hits can't be Evaded\n100% chance to Ignite",
        });
        return {
          calc: calculateBuild(b).offence,
          direct: evalGroupDirect(b),
        };
      };

      // Part 1: Impact
      const impact = partOut(1);
      expect(impact.calc.averageHit).toBeGreaterThan(0);
      expect(impact.calc.hitDps).toBeGreaterThan(0);
      expect(impact.direct.triggerSourceRates?.hitRate).toBeGreaterThan(0);
      expect(impact.direct.attackHitRate).toBeGreaterThan(0);
      expect(impact.direct.attackCritRate).toBeGreaterThan(0);

      // Part 2: Pulse
      const pulse = partOut(2);
      expect(pulse.calc.averageHit).toBeGreaterThan(0);
      expect(pulse.calc.hitDps).toBeGreaterThan(0);
      expect(pulse.direct.triggerSourceRates?.hitRate).toBeGreaterThan(0);

      // Part 3: Ignited Ground (fakeHit: true)
      const ground = partOut(3);
      expect(ground.calc.averageHit).toBe(0);
      expect(ground.calc.hitDps).toBe(0);
      expect(ground.calc.igniteDps).toBeGreaterThan(0);
      expect(ground.calc.totalDps).toBeGreaterThan(0);
      expect(ground.direct.triggerSourceRates?.hitRate).toBe(0);
      expect(ground.direct.attackHitRate).toBe(0);
      expect(ground.direct.attackCritRate).toBe(0);
      expect(ground.direct.triggerSourceRates?.useRate).toBeGreaterThan(0);
    });

    it('gates Gas Arrow part 2 Gas Cloud (fakeHit) trigger hitRate to 0 while keeping useRate > 0', () => {
      const bow = makeWeapon('Bow', { twoHanded: true });
      const b = makeBuild([gemInst('poe2_gasarrow', { skillPart: 2, statSetIndex: 2 })], {
        weapon: bow,
        skillPart: 2,
        customMods: "Your hits can't be Evaded",
      });
      const direct = evalGroupDirect(b);
      expect(direct.offence.averageHit).toBe(0);
      expect(direct.offence.hitDps).toBe(0);
      expect(direct.triggerSourceRates?.hitRate).toBe(0);
      expect(direct.attackHitRate).toBe(0);
      expect(direct.attackCritRate).toBe(0);
      expect(direct.triggerSourceRates?.useRate).toBeGreaterThan(0);
    });

    it('gates Essence Drain part 2 (hit=false DoT) hitRate and hitDps to 0 while preserving Chaos DoT DPS', () => {
      const b = makeBuild([gemInst('poe2_essencedrain', { skillPart: 2, statSetIndex: 2 })], {
        skillPart: 2,
        customMods: '',
      });
      const out = calculateBuild(b).offence;
      const direct = evalGroupDirect(b);
      expect(out.averageHit).toBe(0);
      expect(out.hitDps).toBe(0);
      expect(out.totalDps).toBeGreaterThan(0);
      expect(direct.triggerSourceRates?.hitRate).toBe(0);
      expect(direct.triggerSourceRates?.useRate).toBeGreaterThan(0);
    });
  });

  describe('3. Crossbow Ammunition (Load) vs Firing Skill separation', () => {
    const xbow = makeWeapon('Crossbow', { twoHanded: true, physicalMin: 120, physicalMax: 240 });

    it('enumerates Explosive Shot (Fire) at #1 and Load Explosive Shot (ExplosiveShotAmmoPlayer, hit=false) at #2', () => {
      const grp: SkillGroup = {
        id: 'main',
        label: 'Main',
        enabled: true,
        gems: [gemInst('poe2_explosiveshot')],
      };
      const entries = enumerateGroupActiveSkills('poe2', grp, lookup);
      expect(entries).toHaveLength(2);
      expect(entries[0]!.def.id).toBe('poe2_explosiveshot');
      expect(entries[0]!.def.name.en).toBe('Explosive Shot');
      expect(entries[1]!.def.id).toBe('poe2_explosiveshotammoplayer');
      expect(entries[1]!.def.name.en).toBe('Load Explosive Shot');
      expect(entries[1]!.def.altIds).toContain('ExplosiveShotAmmoPlayer');
      expect(entries[1]!.def.hit).toBe(false);
      expect(entries[1]!.def.modFlags & ModFlag.Attack).not.toBe(0);

      // Verify part stats preserve explicit hit: false
      const partStats = resolveActiveSkillPartAndStats(entries[1]!.def, entries[1]!.inst, grp, 20);
      expect(partStats.hit).toBe(false);
      expect(partStats.attack).toBe(true);
    });

    it('deals full DPS with Crossbow BoltCount/ReloadTime on Fire (#1) and zeroes DPS & hitRate on Load (#2 or direct ExplosiveShotAmmoPlayer)', () => {
      // Index 1 (default): Explosive Shot firing skill
      const fireBuild = makeBuild([gemInst('poe2_explosiveshot', { skillIdAttr: 'ExplosiveShotAmmoPlayer' })], {
        weapon: xbow,
        mainActiveSkillIndex: 1,
        customMods: "Your hits can't be Evaded",
      });
      const fireFull = calculateBuild(fireBuild);
      const fireDirect = evalGroupDirect(fireBuild);
      expect(fireFull.offence.mainSkillName.en).toBe('Explosive Shot');
      expect(fireFull.offence.totalDps).toBeGreaterThan(0);
      expect(fireFull.offence.averageHit).toBeGreaterThan(0);
      expect(fireDirect.triggerSourceRates?.hitRate).toBeGreaterThan(0);
      const atkSpdRow = fireFull.breakdowns.find((r) => r.label === 'Attack Speed')!;
      expect(atkSpdRow.note).toContain('Includes Crossbow Reload');
      expect(atkSpdRow.sources.some((s) => s.source === 'Crossbow Reload Cycle')).toBe(true);

      // Index 2: Load Explosive Shot
      const loadByIndex = makeBuild([gemInst('poe2_explosiveshot')], {
        weapon: xbow,
        mainActiveSkillIndex: 2,
        customMods: "Your hits can't be Evaded\n100% chance to Ignite\n100% chance to Bleed",
      });
      const loadIdxOut = calculateBuild(loadByIndex).offence;
      const loadIdxDirect = evalGroupDirect(loadByIndex);
      expect(loadIdxOut.mainSkillName.en).toBe('Load Explosive Shot');
      expect(loadIdxOut.averageHit).toBe(0);
      expect(loadIdxOut.hitDps).toBe(0);
      expect(loadIdxOut.totalDps).toBe(0);
      expect(loadIdxDirect.triggerSourceRates?.hitRate).toBe(0);
      expect(loadIdxDirect.attackHitRate).toBe(0);
      expect(loadIdxDirect.attackCritRate).toBe(0);
      expect(loadIdxDirect.triggerSourceRates?.useRate).toBeGreaterThanOrEqual(0);

      // Direct gemId: ExplosiveShotAmmoPlayer
      const loadByDirectId = makeBuild([gemInst('ExplosiveShotAmmoPlayer')], {
        weapon: xbow,
        customMods: "Your hits can't be Evaded",
      });
      const loadDirectIdOut = calculateBuild(loadByDirectId).offence;
      expect(loadDirectIdOut.mainSkillName.en).toBe('Load Explosive Shot');
      expect(loadDirectIdOut.averageHit).toBe(0);
      expect(loadDirectIdOut.hitDps).toBe(0);
      expect(loadDirectIdOut.totalDps).toBe(0);
    });

    it('generates Load secondary effect for crossbow ammo gems while excluding Basic Bolt (UnloadAmmoPlayer)', () => {
      const ap = lookup('poe2_armourpiercingrounds')!;
      const apLoad = getPoe2SecondaryGrantedEffect(ap, lookup);
      expect(apLoad).toBeDefined();
      expect(apLoad!.id).toBe('poe2_armourpiercingboltsammoplayer');
      expect(apLoad!.hit).toBe(false);

      const basicBolt = lookup('poe2_unloadammoplayer');
      if (basicBolt) {
        expect(getPoe2SecondaryGrantedEffect(basicBolt, lookup)).toBeUndefined();
      }
    });
  });

  describe('4. Haemocrystals granted skill (TriggeredHaemocrystalsPlayer)', () => {
    it('enumerates TriggeredHaemocrystalsPlayer when linked to Spear of Solaris and calculates cleanly', () => {
      const support = lookup('poe2_haemocrystalssupport')!;
      const [granted] = resolvePoe2SupportGrantedEffects(support, lookup);
      expect(granted).toBeDefined();
      expect(granted!.name).toEqual({ en: 'Haemocrystals', zh: '赤炼水晶', zhTw: '血晶' });
      expect(granted!.altIds).toContain('TriggeredHaemocrystalsPlayer');
      expect(granted!.modFlags & ModFlag.Area).not.toBe(0);
      expect(granted!.modFlags & ModFlag.Projectile).not.toBe(0);
      expect(granted!.cooldown).toBe(0.5);
      expect(granted!.skillData).toMatchObject({
        radius: 20,
        detonationTime: 1.5,
        remainingBleedDamagePct: 8,
        baseProjectiles: 4,
        globalMaxFragments: 20,
        requiresEnemyCondition: 'Bleeding',
      });
      expect(granted!.compiledMods).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'CannotBleed', type: 'FLAG', value: true }),
          expect.objectContaining({ name: 'ProjectileCount', type: 'BASE', value: 3 }),
        ]),
      );

      const grp: SkillGroup = {
        id: 'main',
        label: 'Main',
        enabled: true,
        gems: [gemInst('poe2_spearofsolaris'), gemInst('poe2_haemocrystalssupport')],
      };
      const enumerated = enumerateGroupActiveSkills('poe2', grp, lookup);
      expect(enumerated.map((e) => e.def.id)).toEqual([
        'poe2_spearofsolaris',
        'poe2_triggeredhaemocrystalsplayer',
      ]);

      const spear = makeWeapon('Spear', { twoHanded: false });
      const b = makeBuild([gemInst('poe2_spearofsolaris'), gemInst('poe2_haemocrystalssupport')], {
        weapon: spear,
        mainActiveSkillIndex: 2,
      });
      const out = calculateBuild(b).offence;
      expect(out.mainSkillName).toEqual({ en: 'Haemocrystals', zh: '赤炼水晶', zhTw: '血晶' });
      expect(Number.isFinite(out.totalDps)).toBe(true);
      expect(Number.isNaN(out.averageHit)).toBe(false);
      expect(out.projectileCount).toBe(4);
      expect(out.speed).toBeGreaterThanOrEqual(0);
    });
  });

  describe('5. Temporary Minion (Unearth) vs Permanent Minion (Skeletal Warrior)', () => {
    it('applies Temporary Minion limit bonus and UsedMinionSkillRecently ONLY to Unearth and NOT Skeletal Warrior', () => {
      const profile = { physicalMin: 100, physicalMax: 100, attacksPerSecond: 1, critChance: 0, critMultiplier: 200 };
      const limitDb = new ModDB();
      limitDb.addMods(
        parseModLine('Temporary Minion Skills have +2 to Limit of Minions summoned', 'Synthetic', { game: 'poe2' }),
      );
      const unearthBase = resolveActiveMinionCount({
        game: 'poe2',
        gemInst: { gemId: 'poe2_unearth' },
        playerDb: new ModDB(),
        minionDb: new ModDB(),
        minionBase: { ...profile, ...lookup('poe2_unearth')!.minionBase },
      });
      const unearthBonus = resolveActiveMinionCount({
        game: 'poe2',
        gemInst: { gemId: 'poe2_unearth' },
        playerDb: limitDb,
        minionDb: new ModDB(),
        minionBase: { ...profile, ...lookup('poe2_unearth')!.minionBase },
      });
      expect(unearthBonus).toBe(unearthBase + 2);

      const skelBase = resolveActiveMinionCount({
        game: 'poe2',
        gemInst: { gemId: 'poe2_skeletalwarrior' },
        playerDb: new ModDB(),
        minionDb: new ModDB(),
        minionBase: { ...profile, ...lookup('poe2_skeletalwarrior')!.minionBase },
      });
      const skelBonus = resolveActiveMinionCount({
        game: 'poe2',
        gemInst: { gemId: 'poe2_skeletalwarrior' },
        playerDb: limitDb,
        minionDb: new ModDB(),
        minionBase: { ...profile, ...lookup('poe2_skeletalwarrior')!.minionBase },
      });
      expect(skelBonus).toBe(skelBase);

      // UsedMinionSkillRecently condition via evaluateAurasAndWatchersEye
      const unearthBuild = makeBuild([gemInst('poe2_unearth')]);
      const unearthPlayerDb = new ModDB();
      const unearthMinionDb = new ModDB();
      evaluateAurasAndWatchersEye({
        build: unearthBuild,
        playerDb: unearthPlayerDb,
        minionDb: unearthMinionDb,
        maxMana: 500,
      });
      expect(unearthPlayerDb.getEvalContext().conditions.UsedMinionSkillRecently).toBe(true);
      expect(unearthMinionDb.getEvalContext().conditions.UsedMinionSkillRecently).toBe(true);

      const skelBuild = makeBuild([gemInst('poe2_skeletalwarrior')]);
      const skelPlayerDb = new ModDB();
      const skelMinionDb = new ModDB();
      evaluateAurasAndWatchersEye({
        build: skelBuild,
        playerDb: skelPlayerDb,
        minionDb: skelMinionDb,
        maxMana: 500,
      });
      expect(skelPlayerDb.getEvalContext().conditions.UsedMinionSkillRecently).not.toBe(true);
      expect(skelMinionDb.getEvalContext().conditions.UsedMinionSkillRecently).not.toBe(true);

      // End-to-end conditional damage scaling in calculateBuild (select Bone Construct minion action on hybrid Unearth)
      const condMod = "Minions deal 100% increased Damage if you've used a Minion Skill Recently";
      const unearthMinionGem = () => ({ ...gemInst('poe2_unearth'), skillMinionSkill: 1 });
      const unearthBefore = calculateBuild(makeBuild([unearthMinionGem()])).offence.averageHit;
      const unearthAfter = calculateBuild(
        makeBuild([unearthMinionGem()], {
          customMods: `Your hits can't be Evaded\nNever deal Critical Hits\n${condMod}`,
        }),
      ).offence.averageHit;
      expect(unearthBefore).toBeGreaterThan(0);
      expect(unearthAfter).toBeGreaterThan(unearthBefore * 1.5);

      const skelBefore = calculateBuild(makeBuild([gemInst('poe2_skeletalwarrior')])).offence.totalDps;
      const skelAfter = calculateBuild(
        makeBuild([gemInst('poe2_skeletalwarrior')], {
          customMods: `Your hits can't be Evaded\nNever deal Critical Hits\n${condMod}`,
        }),
      ).offence.totalDps;
      expect(skelBefore).toBeGreaterThan(0);
      expect(skelAfter).toBeCloseTo(skelBefore, 2);
    });
  });

  describe('6. #2872 +3 to Level of all Living Bomb Skills', () => {
    it('scales Living Bomb by +3 levels without affecting Spark', () => {
      const bonusMod = '+3 to Level of all Living Bomb Skills';
      const baseMods = "Your hits can't be Evaded\nNever deal Critical Hits";

      const bombBase = calculateBuild(makeBuild([gemInst('poe2_livingbombplayer')], { customMods: baseMods })).offence;
      const bombScaled = calculateBuild(
        makeBuild([gemInst('poe2_livingbombplayer')], { customMods: `${baseMods}\n${bonusMod}` }),
      ).offence;
      expect(bombBase.averageHit).toBeGreaterThan(0);
      expect(bombScaled.averageHit).toBeGreaterThan(bombBase.averageHit);
      expect(bombScaled.mainSkillLevel).toBe((bombBase.mainSkillLevel ?? 20) + 3);

      const sparkBase = calculateBuild(makeBuild([gemInst('poe2_spark')], { customMods: baseMods })).offence;
      const sparkScaled = calculateBuild(
        makeBuild([gemInst('poe2_spark')], { customMods: `${baseMods}\n${bonusMod}` }),
      ).offence;
      expect(sparkScaled.averageHit).toBeCloseTo(sparkBase.averageHit, 4);
      expect(sparkScaled.mainSkillLevel).toBe(sparkBase.mainSkillLevel);
    });
  });
});

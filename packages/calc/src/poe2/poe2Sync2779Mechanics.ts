import { isSlotActiveForWeaponSet, ModFlag, type Build, type CalcOffenceOutput, type DamageRange, type DamageType, type GemDefinition, type GemInstance } from '@webpob/core';
import { getGemById, getPoe2SpectreMonsterData } from '@webpob/data';
import type { ModDB } from '../modDb.js';

export const novaId = 'poe2_plaguebearernovaplayer';
const poison = { name: 'PoisonChance', type: 'BASE' as const, value: 100, flags: 0, keywordFlags: 0 };

// PoB2 act_dex and sup_dex. Triggered attacks have their own level multipliers.
const domainDamage = [38, 42, 46, 50, 54, 59, 63, 67, 71, 75, 79, 84, 89, 95, 101, 107, 114, 121, 129, 138, 147, 157, 167, 178, 190, 203, 216, 231, 246, 262, 280, 298, 318, 340, 362, 386, 412, 439, 469, 500];
export const poisonSpores = {
  customName: { en: 'Poison Pustule', zh: '剧毒脓疱', zhTw: '劇毒膿皰' },
  skillTypes: ['Attack', 'Area', 'Hit', 'Plant', 'Chaos', 'Physical', 'Triggered', 'SkillGrantedBySupport'],
  castTime: 1, cooldown: 1, baseCritChance: 0, radius: 10, triggerOnCrit: false, allowTriggered: true,
  attackMultipliers: [38, 42, 46, 50, 54, 58, 62, 65, 68, 72, 75, 78, 82, 86, 89, 93, 97, 101, 106, 110, 115, 120, 125, 130, 135, 141, 147, 153, 160, 166, 173, 181, 188, 196, 204, 213, 222, 231, 241, 251],
  compiledMods: [poison],
};

// Item-granted Poison Pustule has no socketable gem in the compact catalog.
export function itemPustule(inst: GemInstance): GemDefinition | undefined {
  const id = 'TriggeredToxicPustuleOnPoisonPlayer';
  if (inst.skillIdAttr !== id && inst.gemId !== 'poe2_' + id.toLowerCase()) return;
  const { attackMultipliers, customName, skillTypes } = poisonSpores;
  return {
    game: 'poe2', id: 'poe2_' + id.toLowerCase(), altIds: [id], category: 'active', color: 'green',
    name: customName, skillTypes: [...skillTypes.filter(t => t !== 'SkillGrantedBySupport'), 'NoAttackOrCastTime'],
    tags: ['attack', 'area', 'chaos', 'plant'], stats: [], compiledMods: [poison],
    modFlags: ModFlag.Hit | ModFlag.Area | ModFlag.Attack, keywordFlags: 0,
    manaCost: 0, castTime: 0, baseCritChance: 0, cooldown: 1,
    skillData: { radius: 10, cooldown: 1 }, attackDamageMultiplierPct: attackMultipliers[19],
    levelScaling: Object.fromEntries(attackMultipliers.map((attackDamageMultiplierPct, i) => [i + 1, { attackDamageMultiplierPct }])),
  };
}

export function poisonSecondary(def: GemDefinition): GemDefinition | undefined {
  if (def.game !== 'poe2') return;
  const nova = def.id === 'poe2_plaguebearer';
  if (!nova && def.id !== 'poe2_toxicdomain') return;
  const id = nova ? 'PlagueBearerNovaPlayer' : 'ToxicDomainPustulePlayer';
  const profile = def.additionalSkillTypeSets?.find(effect => effect.id === id);
  const skillTypes = nova ? ['Area', 'UsableWhileMoving', 'Nova', 'Physical', 'Chaos', 'Hit', 'UsableWhileShapeshifted'] :
    ['Attack', 'Area', 'Hit', 'Plant', 'Physical', 'Chaos', 'Duration', 'NoAttackOrCastTime'];
  return {
    game: 'poe2', id: 'poe2_' + id.toLowerCase(), altIds: [id], category: 'active', color: def.color,
    name: nova ? def.name : { en: 'Toxic Pustule', zh: '剧毒脓疱', zhTw: '劇毒膿皰' },
    cannotBeSupported: profile?.cannotBeSupported, minionSkillTypes: profile?.minionSkillTypes,
    skillTypes, tags: skillTypes.map(t => t.toLowerCase()), stats: [], compiledMods: [poison],
    modFlags: ModFlag.Hit | ModFlag.Area | (nova ? 0 : ModFlag.Attack), keywordFlags: 0,
    manaCost: 0, castTime: 1, baseCritChance: 0, cooldown: 0,
    skillData: nova ? { radius: 18, areaPerStoredPercent: 6 } : { radius: 16 },
    ...(!nova ? { attackDamageMultiplierPct: domainDamage[19],
      levelScaling: Object.fromEntries(domainDamage.map((attackDamageMultiplierPct, i) => [i + 1, { attackDamageMultiplierPct }])) } : {}),
  };
}

const clouds = new Map([
  ['poe2_gasarrow', 2], ['poe2_toxicgrenade', 2], ['poe2_pestilentvolley', 2],
  ['poe2_poisontrap', 1], ['poe2_releasetoxins', 1], ['poe2_ascendancypoisonousconcoction', 2],
  ['poe2_corpsecloud', 1], ['poe2_corpsewadecorpsecloud', 1],
]);

export function applyPoisonPart(build: Build, def: GemDefinition, part: number, quality: number,
  data: Record<string, number | string | boolean>, db: ModDB, enemy: ModDB) {
  const source = 'Skill: ' + def.name.en;
  const add = (name: string, type: 'FLAG' | 'BASE' | 'MORE', value: number | boolean) =>
    db.addMod({ name, type, value, flags: 0, keywordFlags: 0, source });
  const gas = clouds.get(def.id) === part;
  const acid = def.id === 'poe2_ascendancypoisonousconcoction' && build.tree.treeVersion !== '0_5';
  if (gas && (acid || data.fakeHit)) {
    data.gasCloudPoison = true;
    data.fakeHit = true;
    if (acid) add('PoisonChance', 'BASE', 100);
  } else if ((acid && part === 1) || def.id === novaId || def.altIds?.some(id =>
    ['CobraLashPlayer', 'VipersBitePlayer', 'SerpentBearerNovaPlayer'].includes(id))) {
    data.necroticPoison = true;
  }
  if (data.gasCloudPoison || (def.id === 'poe2_poisonburstarrow' && part === 2)) {
    add('CannotBleed', 'FLAG', true);
    add('CannotIgnite', 'FLAG', true);
  }
  if (def.id === 'poe2_explosivespear' && part === 3) {
    data.fakeHit = true;
    add('CannotPoison', 'FLAG', true);
    add('CannotBleed', 'FLAG', true);
  }
  if (def.id === 'poe2_viperstrike' && !def.compiledMods?.some(m => m.name === 'PoisonStacks')) {
    db.addMod({ ...poison, name: 'PoisonStacks', value: 1, source, tags: [{ type: 'Condition', var: 'DualWielding' }] });
  }
  if (def.id === 'poe2_pestilentvolley' && enemy.getEvalContext().conditions.Poisoned) {
    add('AreaOfEffect', 'BASE', 10 + (db.flag('GemlingQuality') ? Math.floor(quality * 0.3) : 0));
  }
  if ((def.id === 'poe2_toxicgrowth' && part === 2) || def.altIds?.some(id =>
    ['TriggeredPoisonSporesPustulePlayer', 'TriggeredToxicPustuleOnPoisonPlayer', 'ToxicDomainPustulePlayer'].includes(id))) {
    const growth = Math.max(0, Math.min(100, Number(build.config.rawInputs?.pustuleDamageTaken) || 0));
    add('Damage', 'MORE', 3 * growth);
    add('AreaOfEffect', 'BASE', growth * 0.15);
  }
}

export interface PoisonOutput {
  gasCloudPoison?: boolean;
  necroticPoison?: boolean;
  poisonStacksMax?: number;
  poisonDpsUnmitigated?: number;
  areaOfEffectRadius?: number;
  plagueBearerStorage?: number;
  plagueBearerStored?: number;
  plagueBearerChargeTime?: number;
}

export function chargePlagueBearer(build: Build, db: ModDB, evaluate: (group: Build['skills'][number]) => CalcOffenceOutput) {
  const active = build.skills.filter(g => g.enabled && (!g.weaponSets?.length || g.weaponSets.includes(build.activeWeaponSet)) &&
    isSlotActiveForWeaponSet(g.slot, build.activeWeaponSet, build.game));
  const bearer = active.find(g => g.gems.some(gem => gem.gemId === 'poe2_plaguebearer' && gem.enabled && gem.enableGlobal1 !== false));
  if (!bearer) return;
  let best = 0;
  for (const group of active) {
    if (group.gems.some(g => g.gemId === 'poe2_plaguebearer')) continue;
    const out: CalcOffenceOutput & PoisonOutput = evaluate(group);
    best = Math.max(best, out.poisonDpsUnmitigated ?? 0);
  }
  db.setStat('PlagueBearerSourceDps', best);
}

export function plagueBearerRelease(db: ModDB, quality: number, useRate: number, enemyArmour: number,
  armourFactor: number, taken: number, ranges: Record<DamageType, DamageRange>, beforeMitigation: Record<DamageType, number>) {
  const rate = 6 + (db.flag('GemlingQuality') ? 0 : Math.floor(quality / 10));
  const storage = (db.getEvalContext().stats.PlagueBearerSourceDps ?? 0) * rate / 100;
  const capacity = storage > 0 ? db.sum('BASE', 'PlagueBearerMaxDamage') : 0;
  const time = capacity > 0 ? capacity / storage : 0;
  // The stored hit bypasses player-side damage modifiers, but enemy armour
  // still mitigates the release. Poison uses the original stored value.
  const armour = Math.max(0, enemyArmour);
  const reduction = armour > 0 ? Math.min(0.75, armour / (armour + armourFactor * capacity)) : 0;
  for (const type of Object.keys(ranges) as DamageType[]) {
    const damage = type === 'Physical' ? capacity * (1 - reduction) * taken : 0;
    ranges[type] = { min: damage, max: damage, average: damage };
    beforeMitigation[type] = type === 'Physical' ? capacity : 0;
  }
  return { plagueBearerStored: capacity, plagueBearerStorage: storage, plagueBearerChargeTime: time,
    speed: time > 0 ? Math.min(useRate, 1 / time) : 0 };
}

// monsterAllyLifeTable[minionLevelTable[gemLevel]], PoB2 Data/Misc.lua
export const POE2_ALLY_LIFE_BY_GEM_LEVEL: readonly number[] = [83, 150, 223, 300, 382, 471, 565, 665, 772, 886, 1007, 1135, 1272, 1417, 1571, 1734, 1907, 2091,
  2285, 2490, 2708, 2938, 3181, 3438, 3709, 3995, 4298, 4617, 4953, 5308, 5682, 6077, 6492, 6930, 7391, 7876,
  8387, 8924, 9489, 10084];
const allyLife = POE2_ALLY_LIFE_BY_GEM_LEVEL;

export function companionPool(build: Build, db: ModDB, deflect: number) {
  const global = db.sum('BASE', ['TakenFromCompanionBeforeYou', 'DamageTakenFromCompanionBeforeLife', 'DamageTakenFromNearestCompanionBeforeLife']) +
    db.sum('BASE', 'TakenFromCompanionBeforeYouFromDeflected') * deflect / 100;
  let supported = 0, unsupported = 0, loyalty = 0;
  for (const group of build.skills) {
    if (!group.enabled || (group.weaponSets?.length && !group.weaponSets.includes(build.activeWeaponSet)) ||
      !isSlotActiveForWeaponSet(group.slot, build.activeWeaponSet, 'poe2')) continue;
    const gems = group.gems.filter(g => g.enabled && g.enableGlobal1 !== false);
    const mods = gems.flatMap(g => {
      const def = getGemById('poe2', g.gemId);
      return def?.category === 'support' ? def.compiledMods ?? [] : [];
    });
    const redirect = Number(mods.find(m => m.name === 'TakenFromCompanionBeforeYou')?.value ?? 0);
    if (!global && !redirect) continue;
    for (const gem of gems) {
      const def = getGemById('poe2', gem.gemId);
      if (def?.category !== 'active' || !def.tags.includes('companion') ||
        def.skillTypes?.includes('MinionsAreUndamagable')) continue;
      const monster = getPoe2SpectreMonsterData(gem.skillMinion);
      if (!monster && !def.minionBase) continue;
      const base = allyLife[Math.min(40, Math.max(1, gem.level)) - 1]!;
      const more = mods.filter(m => m.target === 'minion' && m.name === 'Life' && m.type === 'MORE')
        .reduce((mult, m) => mult * (1 + Number(m.value) / 100), 1);
      // The compact monster's es is energyShieldMult, a fraction of base life converted before modifiers.
      const baseLife = Math.floor(base * (monster?.life ?? 1));
      const remainingLife = baseLife * (1 - Math.min(1, monster?.es ?? 0));
      const life = Math.max(1, Math.round(remainingLife * more *
        (1 + db.sum('INC', ['CompanionLife', 'MinionLife']) / 100) * db.more(['CompanionLife', 'MinionLife'])));
      if (redirect) {
        loyalty = Math.max(loyalty, redirect);
        supported += life;
      } else unsupported += life;
    }
  }
  const percent = global + loyalty;
  const life = db.override('TotalCompanionLife') ?? (supported + (percent ? unsupported * global / percent : 0));
  return { companionAllyDamageMitigation: percent, totalCompanionLife: life };
}

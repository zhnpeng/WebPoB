import {
  isShieldItemType, DAMAGE_TYPES, KeywordFlag, ModFlag, POE2_SQUIRE_SLOTS, getPoe2SquireBaseSlot,
  type Build, type CalcDefenceOutput, type GemDefinition, type Item, type LocalizedText, type Mod, type WeaponBaseStats,
} from '@webpob/core';
import { getBaseItemStats, getPoe2RunesData } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import type { MinionBaseProfile } from '../actorRuntimeTypes.js';
import { injectAttributeScaling, weaponTypeToModFlags } from '../calcSharedHelpers.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { evaluateAttributesTwoPass, type ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import { poe2MinionLife } from './minionLife.js';
import {
  evaluatePoe2UnbakedSocketedRunes, refreshPoe2ItemRunesFromDataset, resolvePoe2ItemLocalRuneLines,
} from './poe2RuneRuntime.js';
import {
  getPoe2SkillWeaponTypes, matchesPoe2WeaponType, type Poe2MetaGemResolution, type ResolvedSkillPartStats,
} from '../multiPartAndMetaRuntime.js';

const attributes = ['Str', 'Dex', 'Int'] as const;
const attributeNames = ['Strength', 'Dexterity', 'Intelligence'] as const;
const colours = ['red', 'green', 'blue'] as const;
const armourStats = {
  armour: 'Armour',
  evasion: 'Evasion',
  energyShield: 'EnergyShield',
  blockChance: 'BlockChance',
  ward: 'Ward',
} as const;

export function squirePartLabel(name: string, skillName: LocalizedText, index: number): LocalizedText {
  switch (name.toLowerCase()) {
    case 'melee': return { en: name, zh: '近战', zhTw: '近戰' };
    case 'projectile': return { en: name, zh: '投射物', zhTw: '投射物' };
    default: {
      if (name === skillName.en) return skillName;
      const label = name || `#${index}`;
      return { en: label, zh: label, zhTw: label };
    }
  }
}

export function squireGemAttributes(level: number, socketed: GemDefinition[]) {
  const result = { Str: 6 * level, Dex: 6 * level, Int: 6 * level };
  for (const gem of socketed) {
    const required = attributes.filter((_, i) => gem.attrWeights?.some(weight => weight > 0)
      ? gem.attrWeights[i]! > 0 : gem.tags.includes(attributeNames[i]!.toLowerCase()));
    if (!required.length) {
      const single = attributes.find((_, i) => gem.color === colours[i]);
      if (single) required.push(single);
    }
    for (const stat of required) result[stat] += required.length === 1 ? 50 : 25;
  }
  return result;
}

function martialWeapon(item: Item, stats: WeaponBaseStats): boolean {
  // The base table represents both caster staves and quarterstaves with weaponType Staff.
  const type = getBaseItemStats(item.baseName, 0, 'poe2')?.itemType;
  if (/^(?:Talisman|Bow|Crossbow|Wand|Staff|Sceptre)$/i.test(type ?? '') ||
      /\b(?:Talisman|Bow|Crossbow|Wand|Staff|Sceptre)$/i.test(item.baseName)) return false;
  return /^(?:Sword|Axe|Mace|Quarterstaff|Spear|Dagger|Claw|Flail)$/i.test(stats.weaponType) ||
    (stats.weaponType === 'Staff' && (type === 'Quarterstaff' || /quarterstaff$/i.test(item.baseName)));
}

type Hand = { item: Item; weaponStats: WeaponBaseStats };

export function resolveSquireEquipment(build: Build) {
  let main: Hand | undefined;
  let off: Hand | undefined;
  let shield = false;
  let offHandBase: ReturnType<typeof getBaseItemStats>;
  const mods: Mod[] = [];
  const datasetRunes = getPoe2RunesData();
  const equipped: { slot: string; item: Item }[] = [];
  for (const slot of POE2_SQUIRE_SLOTS) {
    const rawItem = build.items[build.equipped[slot] ?? ''];
    if (!rawItem || (slot === 'Squire Weapon 2' && main?.weaponStats.twoHanded)) continue;
    const baseSlot = getPoe2SquireBaseSlot(slot)!;
    const item = refreshPoe2ItemRunesFromDataset(rawItem, datasetRunes);
    const base = getBaseItemStats(item.baseName, 0, 'poe2');
    const localRuneLines = resolvePoe2ItemLocalRuneLines(baseSlot, item, datasetRunes, { allowBonded: true });
    const resolved = resolveItemEffectiveStats({
      ...item, slotType: baseSlot,
      ...(localRuneLines.length ? {
        implicits: [...localRuneLines, ...item.implicits], localStatsPrecomputed: item.localStatsPrecomputed ?? false,
      } : {}),
      ...(!item.weaponStats && base?.weapon ? { weaponStats: base.weapon, localStatsPrecomputed: false } : {}),
    }, 'poe2', { allowBonded: true, playerLevel: build.level });
    const weaponStats = resolved.weaponStats;
    if (slot === 'Squire Weapon 1') {
      if (!weaponStats || !martialWeapon(item, weaponStats)) continue;
      main = { item, weaponStats };
    } else if (slot === 'Squire Weapon 2') {
      if (weaponStats) {
        if (weaponStats.twoHanded || !martialWeapon(item, weaponStats)) continue;
        off = { item, weaponStats };
      } else {
        if (!isShieldItemType(base?.itemType) && !/shield|buckler|targe/i.test(item.baseName)) continue;
        offHandBase = base;
        shield = true;
      }
    }
    equipped.push({ slot: baseSlot, item });
    const source = `${slot}: ${item.name}`;
    for (const key of Object.keys(armourStats) as Array<keyof typeof armourStats>) {
      const value = resolved.armourStats?.[key] ?? 0;
      if (value > 0) mods.push({ name: armourStats[key], type: 'BASE', value, flags: 0, keywordFlags: 0, source });
    }
    for (const raw of [...resolved.globalImplicits, ...resolved.globalExplicits]) {
      const normalized = normalizeStatLineToEn(raw.replace(/\{[^}]*\}/g, '').trim(), 'poe2');
      for (const clause of normalized.split(/\r?\n/)) {
        const line = clause.trim().replace(/^Bonded\s*:\s*/i, '');
        const penetration = line.match(/^Attacks with this Weapon Penetrate (\d+)% Elemental Resistances?$/i);
        if (penetration) {
          mods.push({ name: 'ElementalPenetration', value: Number(penetration[1]), type: 'BASE',
            flags: ModFlag.Attack, keywordFlags: 0, source });
        } else {
          mods.push(...parseModLine(line, source, { game: 'poe2' }));
        }
      }
    }
  }
  const runes = evaluatePoe2UnbakedSocketedRunes(equipped, 'poe2', { datasetRunes, allowBonded: true });
  mods.push(...runes.addedMods);
  for (const { source, lines } of runes.addedStatLines) {
    for (const line of lines) mods.push(...parseModLine(line, source, { game: 'poe2' }));
  }
  return { main, off, shield, offHandBase, mods };
}

interface SquireInput {
  build: Build;
  meta: Poe2MetaGemResolution;
  equipment: ReturnType<typeof resolveSquireEquipment>;
  level: number;
  quality: number;
  active: GemDefinition;
  activeLevel: number;
  part: ResolvedSkillPartStats;
  player: Pick<CalcDefenceOutput, 'str' | 'dex' | 'int'>;
  playerDb: ModDB;
  skillDb: ModDB;
  minionDb: ModDB;
}

function setSquireCharges({ build, playerDb, minionDb: db }: SquireInput) {
  const { config } = build;
  const raw = config.rawInputs;
  const parent = playerDb.getEvalContext().multipliers;
  for (const [charge, usePlayerCharges, playerConfigCount] of [
    ['Power', config.usePowerCharges, config.powerCharges],
    ['Frenzy', config.useFrenzyCharges, config.frenzyCharges],
    ['Endurance', config.useEnduranceCharges, config.enduranceCharges],
  ] as const) {
    const charges = `${charge}Charges` as const;
    const chargeMultiplier = `${charge}Charge`;
    const removableMultiplier = `Removable${charge}Charge`;
    const maxStat = `${charges}Max`;
    const max = Math.max(0, 3 + Math.round(db.sum('BASE', [`Max${charges}`, maxStat])));
    const min = Math.max(0, Math.min(max, Math.round(db.sum('BASE', [`Min${charges}`, `${charges}Min`]))));
    const parentCount = Math.max(parent[chargeMultiplier] ?? 0, parent[removableMultiplier] ?? 0);
    const parentMax = parent[maxStat] ?? 3;
    const useMinionCharges = raw?.[`minionsUse${charges}`] === true;
    const rawMinionOverride = raw?.[`minionsOverride${charges}`];
    const parsedMinionOverride =
      (typeof rawMinionOverride === 'number' || (typeof rawMinionOverride === 'string' && rawMinionOverride.trim() !== '')) &&
      Number.isFinite(Number(rawMinionOverride))
        ? Math.max(0, Math.round(Number(rawMinionOverride)))
        : undefined;
    const hasExplicitParentCount = raw?.[`override${charges}`] !== undefined || playerConfigCount !== 3;
    let desired = 0;
    if (parsedMinionOverride !== undefined) {
      desired = useMinionCharges || usePlayerCharges || parentCount > 0 ? parsedMinionOverride : 0;
    } else if (useMinionCharges) {
      desired = max;
    } else if (usePlayerCharges || parentCount > 0) {
      desired = !hasExplicitParentCount && usePlayerCharges && parentMax > 0 && parentCount >= parentMax
        ? max
        : Math.round(parentCount);
    }
    const active = Math.min(max, Math.max(min, desired));
    db.setStat(maxStat, max);
    db.setMultiplier(maxStat, max);
    db.setStat(charges, active);
    db.setMultiplier(chargeMultiplier, active);
    db.setMultiplier(removableMultiplier, Math.max(0, active - min));
    db.setCondition(`Use${charges}`, active > 0);
    db.setCondition(`AtMax${charges}`, max > 0 && active >= max);
  }
}

/** Supply an attack profile to the existing minion engine. It applies Ally* and
 * Minion* modifiers, hit/crit, enemy mitigation and cooldowns exactly once. */
export function resolveSquireAttack(input: SquireInput): MinionBaseProfile {
  const { build, meta, active, part, playerDb, skillDb, minionDb: db } = input;
  const { main, off, shield, offHandBase, mods } = input.equipment;
  const flags = (active.modFlags & ~(ModFlag.Melee | ModFlag.Projectile | ModFlag.Area)) |
    (part.melee ? ModFlag.Melee : 0) | (part.projectile ? ModFlag.Projectile : 0) | (part.area ? ModFlag.Area : 0) |
    ModFlag.Attack | ModFlag.Hit |
    weaponTypeToModFlags(main?.weaponStats.weaponType, main?.weaponStats.twoHanded, 'poe2');
  const keywords = active.keywordFlags | KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Hit;
  const add = (name: string, value: Mod['value'], type: Mod['type'] = 'BASE') =>
    db.addMod({ name, value, type, flags: 0, keywordFlags: 0, source: 'Summon Squire' });
  db.setCondition('UsingShield', shield);
  db.setCondition('DualWielding', Boolean(main && off));
  db.setCondition('Unarmed', !main);
  db.setCondition('Companion', true);
  db.setStat('SquireGemLevel', input.level);
  db.addMods(mods);
  add('ElementalResist', 30);
  add('DamageTaken', -80, 'MORE');
  add('SquireLifeAppliesToToughness', true, 'FLAG');
  add('LifeRegenPercent', 20);
  // Steady-state estimate: each distinct enabled payload was used in the last 8 seconds.
  const distinct = new Set(meta.payloadActives.map(({ def }) => def.id)).size;
  add('Damage', 20 * distinct, 'MORE');
  db.separateInheritedDamageMultipliers();

  // Only the selected skill and its supports belong to this actor. Parent
  // attack modifiers must stay on the player, including the player's weapon.
  const inherited = new Set(playerDb.entriesByPrefix('').flatMap(([, mods]) => mods));
  for (const [, list] of skillDb.entriesByPrefix('')) {
    for (const mod of list) {
      if (/^(Skill|Support): /.test(mod.source) && !inherited.has(mod)) db.addMod(mod);
    }
  }
  const raw = build.config.rawInputs;
  db.setCondition('MinionInPresence', (raw?.minionInPresence ?? raw?.conditionMinionInPresence ?? raw?.conditionAllyInPresence) !== false);

  setSquireCharges(input);
  const gems = [...meta.payloadActives, ...(meta.routedSupports ?? [])];
  const base = squireGemAttributes(input.level, gems.map(({ def }) => def));
  attributes.forEach((stat, i) => {
    const shared = [`CompanionsGainPlayer${stat}`, `${attributeNames[i]}AddedToCompanions`]
      .some(name => playerDb.flag(name, flags, keywords) || db.flag(name, flags, keywords));
    const playerStat = [input.player.str, input.player.dex, input.player.int][i]!;
    add(stat, base[stat] + input.quality + (shared ? playerStat : 0));
  });
  const { str, dex, int } = evaluateAttributesTwoPass(db);
  injectAttributeScaling(db, str, dex, int);
  if (str > 0 && !db.flag('NoStrLifeBonus')) {
    db.addMod({ name: 'Life', type: 'BASE', value: str * 2, flags: 0, keywordFlags: KeywordFlag.Minion, source: `Strength (${str})` });
  }
  db.setStat('Life', poe2MinionLife({ gemId: 'poe2_summonsquire' }, input.level, db).life);

  const required = getPoe2SkillWeaponTypes(active);
  const hands = [main, off].filter((hand): hand is Hand => Boolean(hand));
  const usable = main && part.attack && hands.every(hand => !required?.length ||
    required.some(type => matchesPoe2WeaponType(type, { ...hand, usingShield: shield, offHandBase })));
  if (!usable) {
    // Block flat damage from auras too when the required weapon is absent.
    for (const type of DAMAGE_TYPES) db.addMod({ name: `DealNo${type}`, type: 'FLAG', value: true,
      flags: 0, keywordFlags: 0, source: 'Summon Squire' });
  }
  const multiplier = (part.attackDamageMultiplierPct ?? 100) / 100;
  const additionalTime = Number(part.skillData.additionalAttackTime ?? active.skillData?.additionalAttackTime ?? 0);
  const elementalDamage: MinionBaseProfile['elementalDamage'] = {};
  let physicalMin = 0, physicalMax = 0, critChance = 0, time = 0;
  for (const { weaponStats: weapon } of hands) {
    physicalMin += weapon.physicalMin * multiplier / hands.length;
    physicalMax += weapon.physicalMax * multiplier / hands.length;
    critChance += weapon.critChance / hands.length;
    time += (1 / weapon.attacksPerSecond + additionalTime) / hands.length;
    for (const type of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
      const range = weapon.elementalDamage?.[type];
      if (!range) continue;
      const total = elementalDamage[type] ??= [0, 0];
      total[0] += range[0] * multiplier / hands.length;
      total[1] += range[1] * multiplier / hands.length;
    }
  }
  return {
    physicalMin, physicalMax, elementalDamage, attacksPerSecond: time > 0 ? part.attackSpeedMultiplier / time : 0,
    critChance, critMultiplier: 200, baseLevel: input.activeLevel, baseLimit: 1,
    damageEffectivenessPct: part.attackDamageMultiplierPct ?? part.damageEffectivenessPct,
    modFlags: flags, keywordFlags: keywords, minionSkillTypes: active.skillTypes, cooldown: active.cooldown,
  };
}

import {
  isShieldItemType, DAMAGE_TYPES, KeywordFlag, ModFlag, POE2_SQUIRE_SLOTS, getPoe2SquireBaseSlot,
  type Build, type CalcDefenceOutput, type GemDefinition, type Item, type Mod, type WeaponBaseStats,
} from '@webpob/core';
import { getBaseItemStats, getPoe2RunesData } from '@webpob/data';
import { normalizeStatLineToEn } from '@webpob/i18n';
import type { MinionBaseProfile } from '../actorRuntimeTypes.js';
import { injectAttributeScaling, weaponTypeToModFlags } from '../calcSharedHelpers.js';
import { resolveItemEffectiveStats } from '../localItem.js';
import { evaluateAttributesTwoPass, type ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';
import {
  evaluatePoe2UnbakedSocketedRunes, refreshPoe2ItemRunesFromDataset, resolvePoe2ItemLocalRuneLines,
} from './poe2RuneRuntime.js';
import {
  getPoe2SkillWeaponTypes, matchesPoe2WeaponType, type Poe2MetaGemResolution, type ResolvedSkillPartStats,
} from '../multiPartAndMetaRuntime.js';

const attributes = ['Str', 'Dex', 'Int'] as const;
const attributeNames = ['Strength', 'Dexterity', 'Intelligence'] as const;
const colours = ['red', 'green', 'blue'] as const;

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
    for (const raw of [...resolved.globalImplicits, ...resolved.globalExplicits]) {
      const line = normalizeStatLineToEn(raw.replace(/\{[^}]*\}/g, '').trim(), 'poe2').replace(/^Bonded\s*:\s*/i, '');
      const penetration = line.match(/^Attacks with this Weapon Penetrate (\d+)% Elemental Resistances?$/i);
      if (penetration) {
        mods.push({ name: 'ElementalPenetration', value: Number(penetration[1]), type: 'BASE',
          flags: ModFlag.Attack, keywordFlags: 0, source });
      } else {
        mods.push(...parseModLine(line, source, { game: 'poe2' }));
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
  level: number;
  active: GemDefinition;
  activeLevel: number;
  part: ResolvedSkillPartStats;
  player: Pick<CalcDefenceOutput, 'str' | 'dex' | 'int'>;
  playerDb: ModDB;
  skillDb: ModDB;
  minionDb: ModDB;
}

/** Supply an attack profile to the existing minion engine. It applies Ally* and
 * Minion* modifiers, hit/crit, enemy mitigation and cooldowns exactly once. */
export function resolveSquireAttack(input: SquireInput): MinionBaseProfile {
  const { build, meta, active, part, playerDb, skillDb, minionDb: db } = input;
  const { main, off, shield, offHandBase, mods } = resolveSquireEquipment(build);
  const flags = active.modFlags | ModFlag.Attack | ModFlag.Hit |
    weaponTypeToModFlags(main?.weaponStats.weaponType, main?.weaponStats.twoHanded, 'poe2');
  const keywords = active.keywordFlags | KeywordFlag.Minion | KeywordFlag.Attack | KeywordFlag.Hit;
  const add = (name: string, value: number, type: Mod['type'] = 'BASE') =>
    db.addMod({ name, value, type, flags: 0, keywordFlags: 0, source: 'Summon Squire' });
  db.setCondition('UsingShield', shield);
  db.setCondition('DualWielding', Boolean(main && off));
  db.setCondition('Unarmed', !main);
  db.setCondition('Companion', true);
  db.addMods(mods);

  // Only the selected skill and its supports belong to this actor. Parent
  // attack modifiers must stay on the player, including the player's weapon.
  const inherited = new Set(playerDb.entriesByPrefix('').flatMap(([, mods]) => mods));
  for (const [, list] of skillDb.entriesByPrefix('')) {
    for (const mod of list) {
      if (/^(Skill|Support): /.test(mod.source) && !inherited.has(mod)) db.addMod(mod);
    }
  }
  for (const [name, list] of playerDb.entriesByPrefix('Companion')) {
    const target = name.slice('Companion'.length).replace(/^GainAs/, 'DamageGainAs');
    if (!/^(Damage|Speed|CritChance|CritMultiplier|PoisonChance|BleedChance|IgniteChance|DamageGainAs\w+)$/.test(target)) continue;
    for (const mod of list) db.addMod({ ...mod, name: target });
  }

  const gems = [...meta.payloadActives, ...(meta.routedSupports ?? [])];
  const base = squireGemAttributes(input.level, gems.map(({ def }) => def));
  attributes.forEach((stat, i) => {
    const shared = [`CompanionsGainPlayer${stat}`, `${attributeNames[i]}AddedToCompanions`]
      .some(name => playerDb.flag(name, flags, keywords) || db.flag(name, flags, keywords));
    const playerStat = [input.player.str, input.player.dex, input.player.int][i]!;
    add(stat, base[stat] + (shared ? playerStat : 0));
  });
  const { str, dex, int } = evaluateAttributesTwoPass(db);
  injectAttributeScaling(db, str, dex, int);

  // Steady-state estimate: each distinct enabled payload was used in the last 8 seconds.
  const distinct = new Set(meta.payloadActives.map(({ def }) => def.id)).size;
  add('Damage', 20 * distinct, 'MORE');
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

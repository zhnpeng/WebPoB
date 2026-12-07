import { ModFlag, type Build, type EquipmentSlotId, type Item, type Mod } from '@webpob/core';
import {
  findPoe1AnimateGuardianPreset,
  type Poe1AnimateGuardianExclusiveGroup,
} from '@webpob/data';
import type { ModDB } from '../modDb.js';
import { parseModLine } from '../modParser.js';

export const POE1_ANIMATE_GUARDIAN_SLOTS: readonly EquipmentSlotId[] = [
  'Weapon 1',
  'Weapon 2',
  'Helmet',
  'Body Armour',
  'Gloves',
  'Boots',
];

const mkMod = (
  name: string,
  type: Mod['type'],
  value: Mod['value'],
  source: string,
  flags = 0,
  keywordFlags = 0,
): Mod => ({ name, type, value, flags, keywordFlags, source });

function countSocketColor(sockets: string | undefined, letter: 'R' | 'G' | 'B' | 'W'): number {
  if (!sockets) return 0;
  let count = 0;
  for (const ch of sockets.toUpperCase()) {
    if (ch === letter) count++;
  }
  return count;
}

function parseCsvIds(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function findActiveAnimateGuardianGem(build: Build) {
  let firstEnabled: { gem: Build['skills'][number]['gems'][number]; isMain: boolean } | undefined;
  for (const grp of build.skills) {
    if (!grp.enabled) continue;
    if (grp.slot) {
      const isSwapSlot = grp.slot === 'Weapon 1 Swap' || grp.slot === 'Weapon 2 Swap';
      const isMainWeaponSlot = grp.slot === 'Weapon 1' || grp.slot === 'Weapon 2';
      if (build.activeWeaponSet === 1 && isSwapSlot) continue;
      if (build.activeWeaponSet === 2 && isMainWeaponSlot) continue;
    }
    const isMain = grp.id === build.mainSkillGroupId;
    for (const gm of grp.gems) {
      if (!gm.enabled || !/^poe1_animateguardian/i.test(gm.gemId)) continue;
      if (isMain) return gm;
      if (!firstEnabled) firstEnabled = { gem: gm, isMain };
    }
  }
  return firstEnabled?.gem;
}

function hasExistingScorch(playerDb: ModDB, enemyDb: ModDB, build: Build): boolean {
  if (build.config.rawInputs?.conditionEnemyScorched) return true;
  if (playerDb.getEvalContext().conditions.EnemyScorched) return true;
  const enemyHasScorch = enemyDb
    .entriesByPrefix('')
    .some(([, mods]) =>
      mods.some(
        (m) =>
          m.type === 'BASE' &&
          /^(?:Elemental|Fire|Cold|Lightning)Resist$/.test(m.name) &&
          typeof m.value === 'number' &&
          m.value < 0 &&
          /scorch/i.test(m.source),
      ),
    );
  if (enemyHasScorch) return true;
  const playerHasScorch = playerDb
    .calcStat('EnemyFireResist')
    .sources.some((s) => s.type === 'BASE' && typeof s.value === 'number' && s.value < 0 && /scorch/i.test(s.source));
  return playerHasScorch;
}

function hasExistingIntimidated(playerDb: ModDB, enemyDb: ModDB, build: Build): boolean {
  if (build.config.enemyIntimidated) return true;
  if (playerDb.getEvalContext().conditions.EnemyIntimidated) return true;
  if (enemyDb.getEvalContext().conditions.Intimidated) return true;
  return playerDb
    .calcStat('EnemyDamageTaken', ModFlag.Attack)
    .sources.some((s) => /intimidat/i.test(s.source));
}

function hasExistingUnnerved(playerDb: ModDB, enemyDb: ModDB, build: Build): boolean {
  if (build.config.enemyUnnerved) return true;
  if (playerDb.getEvalContext().conditions.EnemyUnnerved) return true;
  if (enemyDb.getEvalContext().conditions.Unnerved) return true;
  return playerDb
    .calcStat('EnemyDamageTaken', ModFlag.Spell)
    .sources.some((s) => /unnerv/i.test(s.source));
}

function applyItemLinesFromAnimateGuardian(
  item: Item,
  agScorchEffectInc: number,
  build: Build,
  playerDb: ModDB,
  minionDb: ModDB,
  enemyDb: ModDB,
  coveredGroups: Set<Poe1AnimateGuardianExclusiveGroup>,
  coveredNamesLower: Set<string>,
): void {
  const itemLabel = (item.name && item.name !== 'New Item' ? item.name : item.baseName).trim() || 'Item';
  const src = `Animate Guardian: ${itemLabel}`;
  if (item.name) coveredNamesLower.add(item.name.trim().toLowerCase());

  const lines = [...(item.implicits ?? []), ...(item.explicits ?? [])];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // 1. Crown of the Tyrant socket-color flat added damage to You and Allies
    const mTyrantFlat = line.match(
      /^(?:You and )?(?:Nearby Allies|Allies within [\d.]+ metres) have (\d+) to (\d+) added (Fire|Cold|Lightning|Chaos|Physical) Damage per (Red|Green|Blue|White) Socket$/i,
    );
    if (mTyrantFlat) {
      const colorChar = mTyrantFlat[4]![0]!.toUpperCase() as 'R' | 'G' | 'B' | 'W';
      const cnt = countSocketColor(item.sockets, colorChar);
      if (cnt > 0) {
        const el = mTyrantFlat[3]![0]!.toUpperCase() + mTyrantFlat[3]!.slice(1).toLowerCase();
        const minVal = Number(mTyrantFlat[1]) * cnt;
        const maxVal = Number(mTyrantFlat[2]) * cnt;
        playerDb.addMods([mkMod(`${el}Min`, 'BASE', minVal, src), mkMod(`${el}Max`, 'BASE', maxVal, src)]);
        minionDb.addMods([mkMod(`${el}Min`, 'BASE', minVal, src), mkMod(`${el}Max`, 'BASE', maxVal, src)]);
        coveredGroups.add('helmet');
      }
      continue;
    }

    // 2. Kingmaker / Ally Culling Strike
    if (/^(?:You and )?(?:Nearby Allies|Allies within [\d.]+ metres) have Culling Strike$/i.test(line)) {
      playerDb.addMod(mkMod('CullingStrike', 'FLAG', true, src));
      minionDb.addMod(mkMod('CullingStrike', 'FLAG', true, src));
      coveredGroups.add('weapon');
      continue;
    }

    // 3. Kingmaker / Ally +N Fortification (upstream ModParser.lua:505 -> MinimumFortification)
    const mAllyFort = line.match(
      /^(?:You and )?(?:Nearby Allies|Allies within [\d.]+ metres) have \+(\d+) Fortification$/i,
    );
    if (mAllyFort) {
      const stacks = Number(mAllyFort[1]);
      playerDb.addMod(mkMod('MinimumFortification', 'BASE', stacks, src));
      minionDb.addMod(mkMod('MinimumFortification', 'BASE', stacks, src));
      coveredGroups.add('weapon');
      continue;
    }

    // 4. Kingmaker / Ally +N% to Critical Strike Multiplier
    const mAllyCritMulti = line.match(
      /^(?:You and )?(?:Nearby Allies|Allies within [\d.]+ metres) have \+(\d+)% to Critical Strike Multiplier$/i,
    );
    if (mAllyCritMulti) {
      const val = Number(mAllyCritMulti[1]);
      playerDb.addMod(mkMod('CritMultiplier', 'BASE', val, src));
      minionDb.addMod(mkMod('CritMultiplier', 'BASE', val, src));
      coveredGroups.add('weapon');
      continue;
    }

    // 5. Garb of the Ephemeral (Allies Action Speed floor + Enemies cannot Crit)
    if (
      /^(?:You and )?(?:Nearby Allies|Allies within [\d.]+ metres) cannot have their Action Speed modified to below Base Value$/i.test(
        line,
      )
    ) {
      playerDb.addMod(mkMod('ActionSpeedCannotBeModifiedBelowBase', 'FLAG', true, src));
      minionDb.addMod(mkMod('ActionSpeedCannotBeModifiedBelowBase', 'FLAG', true, src));
      coveredGroups.add('body');
      continue;
    }
    if (/^(?:Nearby Enemies|Enemies within [\d.]+ metres) cannot deal Critical Strikes$/i.test(line)) {
      playerDb.addMod(mkMod('EnemyCannotCrit', 'FLAG', true, src));
      enemyDb.addMod(mkMod('CannotCrit', 'FLAG', true, src));
      coveredGroups.add('body');
      continue;
    }

    // 6. Sign of the Sin Eater (Elemental Ailments transferred to AG -> Allies immune)
    if (
      /^Enemies inflict Elemental Ailments on you instead of (?:nearby Allies|Allies within [\d.]+ metres)$/i.test(
        line,
      )
    ) {
      playerDb.addMod(mkMod('ElementalAilmentImmune', 'FLAG', true, src));
      minionDb.addMod(mkMod('ElementalAilmentImmune', 'FLAG', true, src));
      coveredGroups.add('weapon');
      continue;
    }

    // 7. Dying Breath: Enemies within X metres have N% increased Effect of Curses on them
    const mEnemyCurseEff = line.match(
      /^(?:Nearby Enemies|Enemies within [\d.]+ metres) have (\d+)% increased Effect of Curses on them$/i,
    );
    if (mEnemyCurseEff) {
      enemyDb.addMod(mkMod('CurseEffectOnSelf', 'INC', Number(mEnemyCurseEff[1]), src));
      coveredGroups.add('weapon');
      continue;
    }

    // 8. Nearby Enemies -N% to all Resistances / all Elemental Resistances / single Resistance
    const mEnemyAllRes = line.match(
      /^(?:Nearby Enemies|Enemies within [\d.]+ metres) have (-\d+)% to all Resistances$/i,
    );
    if (mEnemyAllRes) {
      const val = Number(mEnemyAllRes[1]);
      enemyDb.addMods([
        mkMod('FireResist', 'BASE', val, src),
        mkMod('ColdResist', 'BASE', val, src),
        mkMod('LightningResist', 'BASE', val, src),
        mkMod('ChaosResist', 'BASE', val, src),
      ]);
      coveredGroups.add('helmet');
      continue;
    }
    const mEnemyEleRes = line.match(
      /^(?:Nearby Enemies|Enemies within [\d.]+ metres) have (-\d+)% to all Elemental Resistances$/i,
    );
    if (mEnemyEleRes) {
      const val = Number(mEnemyEleRes[1]);
      enemyDb.addMods([
        mkMod('FireResist', 'BASE', val, src),
        mkMod('ColdResist', 'BASE', val, src),
        mkMod('LightningResist', 'BASE', val, src),
      ]);
      coveredGroups.add('helmet');
      continue;
    }
    const mEnemySingleRes = line.match(
      /^(?:Nearby Enemies|Enemies within [\d.]+ metres) have (-\d+)% to (Fire|Cold|Lightning|Chaos) Resistance$/i,
    );
    if (mEnemySingleRes) {
      const val = Number(mEnemySingleRes[1]);
      const el = mEnemySingleRes[2]![0]!.toUpperCase() + mEnemySingleRes[2]!.slice(1).toLowerCase();
      enemyDb.addMod(mkMod(`${el}Resist`, 'BASE', val, src));
      coveredGroups.add('helmet');
      continue;
    }

    // 9. Legacy of Fury: Nearby Enemies / Enemies within 3 metres are Scorched
    if (/^(?:Nearby Enemies|Enemies within [\d.]+ metres) are Scorched$/i.test(line)) {
      if (!hasExistingScorch(playerDb, enemyDb, build)) {
        const scorchVal = Math.min(30, Math.floor(10 * Math.max(0, 1 + agScorchEffectInc / 100) + 1e-9));
        if (scorchVal > 0) {
          enemyDb.addMod(mkMod('ElementalResist', 'BASE', -scorchVal, `${src} (Scorched)`));
          playerDb.setCondition('EnemyScorched', true);
          enemyDb.setCondition('Scorched', true);
        }
      }
      coveredGroups.add('boots');
      continue;
    }

    // 10. Intimidate / Unnerve / Exposure / Blind on AG items
    if (
      /^(?:Nearby Enemies|Enemies within [\d.]+ metres) are Intimidated$/i.test(line) ||
      /^Intimidate Enemies for \d+ seconds on Hit$/i.test(line) ||
      /^Intimidate Enemies on Hit$/i.test(line)
    ) {
      if (!hasExistingIntimidated(playerDb, enemyDb, build)) {
        playerDb.setCondition('EnemyIntimidated', true);
        enemyDb.setCondition('Intimidated', true);
        playerDb.addMod(mkMod('EnemyDamageTaken', 'INC', 10, `${src} (Intimidated)`, ModFlag.Attack));
      }
      coveredGroups.add('gloves_debuff');
      continue;
    }
    if (
      /^(?:Nearby Enemies|Enemies within [\d.]+ metres) are Unnerved$/i.test(line) ||
      /^Unnerve Enemies for \d+ seconds on Hit$/i.test(line) ||
      /^Unnerve Enemies on Hit$/i.test(line)
    ) {
      if (!hasExistingUnnerved(playerDb, enemyDb, build)) {
        playerDb.setCondition('EnemyUnnerved', true);
        enemyDb.setCondition('Unnerved', true);
        playerDb.addMod(mkMod('EnemyDamageTaken', 'INC', 10, `${src} (Unnerved)`, ModFlag.Spell));
      }
      coveredGroups.add('gloves_debuff');
      continue;
    }
    const mExposure =
      line.match(
        /^Inflict (Fire|Cold|Lightning) Exposure on Hit,\s*applying -(\d+)% to \1 Resistance$/i,
      ) ??
      line.match(/^(?:Nearby Enemies|Enemies within [\d.]+ metres) have (Fire|Cold|Lightning) Exposure$/i);
    if (mExposure) {
      const el = mExposure[1]![0]!.toUpperCase() + mExposure[1]!.slice(1).toLowerCase();
      const mag = mExposure[2] ? Number(mExposure[2]) : 10;
      enemyDb.addMod(mkMod(`${el}Resist`, 'BASE', -mag, `${src} (${el} Exposure)`));
      coveredGroups.add('gloves_exposure');
      continue;
    }
    if (
      /^(?:Nearby Enemies|Enemies within [\d.]+ metres) are Blinded$/i.test(line) ||
      /^Enemies near corpses affected by your Curses are Blinded$/i.test(line)
    ) {
      enemyDb.setCondition('Blinded', true);
      playerDb.setCondition('EnemyBlinded', true);
      coveredGroups.add('gloves_debuff');
      continue;
    }

    // 11. Nearby Enemies take N% increased Damage
    const mEnemyTaken = line.match(
      /^(?:Nearby Enemies|Enemies within [\d.]+ metres) take (\d+)% increased (Physical |Fire |Cold |Lightning |Chaos |Elemental )?Damage$/i,
    );
    if (mEnemyTaken) {
      const val = Number(mEnemyTaken[1]);
      const rawType = (mEnemyTaken[2] ?? '').trim();
      const stat = rawType
        ? `${rawType[0]!.toUpperCase()}${rawType.slice(1).toLowerCase()}DamageTaken`
        : 'DamageTaken';
      enemyDb.addMod(mkMod(stat, 'INC', val, src));
      continue;
    }

    // 12. Generic Ally-aura modifiers (`Allies within X metres gain/have/deal ...` — e.g. Leer Cast 50% inc Damage, Dying Breath 18% inc Damage, Rarity, Speed, Resists)
    const mAllyGeneric = line.match(
      /^(?:You and )?(?:Nearby Allies|Allies within [\d.]+ metres)\s+(?:have|gain|deal)\s+(.+)$/i,
    );
    if (mAllyGeneric) {
      const inner = mAllyGeneric[1]!.trim();
      const parsed = parseModLine(inner, src, { game: 'poe1' });
      for (const pm of parsed) {
        if (pm.target === 'enemy') continue;
        playerDb.addMod({ ...pm, source: src });
        minionDb.addMod({ ...pm, source: src });
      }
      continue;
    }
  }
}

function applyAnimateGuardianPreset(
  presetId: string,
  build: Build,
  playerDb: ModDB,
  minionDb: ModDB,
  enemyDb: ModDB,
): void {
  switch (presetId) {
    case 'kingmaker': {
      const src = 'Animate Guardian: Kingmaker';
      playerDb.addMods([
        mkMod('CritMultiplier', 'BASE', 50, src),
        mkMod('CullingStrike', 'FLAG', true, src),
        mkMod('MinimumFortification', 'BASE', 10, src),
        mkMod('ItemRarity', 'INC', 30, src),
      ]);
      minionDb.addMods([
        mkMod('CritMultiplier', 'BASE', 50, src),
        mkMod('CullingStrike', 'FLAG', true, src),
        mkMod('MinimumFortification', 'BASE', 10, src),
      ]);
      break;
    }
    case 'dying_breath': {
      const src = 'Animate Guardian: Dying Breath';
      playerDb.addMod(mkMod('Damage', 'INC', 18, src));
      minionDb.addMod(mkMod('Damage', 'INC', 18, src));
      enemyDb.addMod(mkMod('CurseEffectOnSelf', 'INC', 18, src));
      break;
    }
    case 'sign_of_the_sin_eater': {
      const src = 'Animate Guardian: Sign of the Sin Eater';
      playerDb.addMod(mkMod('ElementalAilmentImmune', 'FLAG', true, src));
      minionDb.addMod(mkMod('ElementalAilmentImmune', 'FLAG', true, src));
      break;
    }
    case 'crown_of_the_tyrant_green':
    case 'crown_of_the_tyrant_red':
    case 'crown_of_the_tyrant_blue':
    case 'crown_of_the_tyrant_white': {
      const src = 'Animate Guardian: Crown of the Tyrant';
      enemyDb.addMods([
        mkMod('FireResist', 'BASE', -10, src),
        mkMod('ColdResist', 'BASE', -10, src),
        mkMod('LightningResist', 'BASE', -10, src),
        mkMod('ChaosResist', 'BASE', -10, src),
      ]);
      const flatByPreset: Record<string, [string, number, number]> = {
        crown_of_the_tyrant_red: ['Fire', 64, 96],
        crown_of_the_tyrant_green: ['Cold', 56, 88],
        crown_of_the_tyrant_blue: ['Lightning', 16, 144],
        crown_of_the_tyrant_white: ['Chaos', 47, 61],
      };
      const [el, minVal, maxVal] = flatByPreset[presetId]!;
      playerDb.addMods([mkMod(`${el}Min`, 'BASE', minVal, src), mkMod(`${el}Max`, 'BASE', maxVal, src)]);
      minionDb.addMods([mkMod(`${el}Min`, 'BASE', minVal, src), mkMod(`${el}Max`, 'BASE', maxVal, src)]);
      break;
    }
    case 'leer_cast': {
      const src = 'Animate Guardian: Leer Cast';
      playerDb.addMod(mkMod('Damage', 'INC', 50, src));
      minionDb.addMod(mkMod('Damage', 'INC', 50, src));
      break;
    }
    case 'helm_minus_fire_res':
      enemyDb.addMod(mkMod('FireResist', 'BASE', -9, 'Animate Guardian: Influence Helmet (-9% Fire Res)'));
      break;
    case 'helm_minus_cold_res':
      enemyDb.addMod(mkMod('ColdResist', 'BASE', -9, 'Animate Guardian: Influence Helmet (-9% Cold Res)'));
      break;
    case 'helm_minus_lightning_res':
      enemyDb.addMod(mkMod('LightningResist', 'BASE', -9, 'Animate Guardian: Influence Helmet (-9% Lightning Res)'));
      break;
    case 'helm_minus_chaos_res':
      enemyDb.addMod(mkMod('ChaosResist', 'BASE', -9, 'Animate Guardian: Influence Helmet (-9% Chaos Res)'));
      break;
    case 'garb_of_the_ephemeral': {
      const src = 'Animate Guardian: Garb of the Ephemeral';
      playerDb.addMods([
        mkMod('ActionSpeedCannotBeModifiedBelowBase', 'FLAG', true, src),
        mkMod('EnemyCannotCrit', 'FLAG', true, src),
      ]);
      minionDb.addMod(mkMod('ActionSpeedCannotBeModifiedBelowBase', 'FLAG', true, src));
      enemyDb.addMod(mkMod('CannotCrit', 'FLAG', true, src));
      break;
    }
    case 'gloves_intimidate': {
      if (!hasExistingIntimidated(playerDb, enemyDb, build)) {
        const src = 'Animate Guardian: Intimidate Gloves';
        playerDb.setCondition('EnemyIntimidated', true);
        enemyDb.setCondition('Intimidated', true);
        playerDb.addMod(mkMod('EnemyDamageTaken', 'INC', 10, src, ModFlag.Attack));
      }
      break;
    }
    case 'gloves_unnerve': {
      if (!hasExistingUnnerved(playerDb, enemyDb, build)) {
        const src = 'Animate Guardian: Unnerve Gloves';
        playerDb.setCondition('EnemyUnnerved', true);
        enemyDb.setCondition('Unnerved', true);
        playerDb.addMod(mkMod('EnemyDamageTaken', 'INC', 10, src, ModFlag.Spell));
      }
      break;
    }
    case 'asenaths_gentle_touch': {
      enemyDb.setCondition('Blinded', true);
      playerDb.setCondition('EnemyBlinded', true);
      break;
    }
    case 'gloves_fire_exposure':
      enemyDb.addMod(mkMod('FireResist', 'BASE', -11, 'Animate Guardian: Eldritch Gloves (Fire Exposure)'));
      break;
    case 'gloves_cold_exposure':
      enemyDb.addMod(mkMod('ColdResist', 'BASE', -11, 'Animate Guardian: Eldritch Gloves (Cold Exposure)'));
      break;
    case 'gloves_lightning_exposure':
      enemyDb.addMod(mkMod('LightningResist', 'BASE', -11, 'Animate Guardian: Eldritch Gloves (Lightning Exposure)'));
      break;
    case 'legacy_of_fury': {
      if (!hasExistingScorch(playerDb, enemyDb, build)) {
        // Legacy of Fury mid-roll: 40% increased Effect of Scorch -> -14% all Elemental Resistances
        enemyDb.addMod(mkMod('ElementalResist', 'BASE', -14, 'Animate Guardian: Legacy of Fury (Scorched)'));
        playerDb.setCondition('EnemyScorched', true);
        enemyDb.setCondition('Scorched', true);
      }
      break;
    }
    case 'windscream':
      // Utility marker (+1 AG Curse Limit); no direct player DPS/EHP stat change
      break;
  }
}

export interface ApplyPoe1AnimateGuardianContext {
  build: Build;
  playerDb: ModDB;
  minionDb: ModDB;
  enemyDb: ModDB;
}

/**
 * Evaluates PoE 1 Animate Guardian ally buffs & nearby enemy debuffs from:
 * 1. A dedicated PoB `<ItemSet>` bound to `Animate Guardian` (`gem.skillMinionItemSet`, distinct from the player's active ItemSet), AND
 * 2. Quick-toggle AG equipment presets stored in `build.config.rawInputs.activeAnimateGuardianItems`.
 *
 * Runs before curse-effect aggregation so `Dying Breath`'s `+18% Curse Effect on Nearby Enemies`
 * automatically scales player Hexes and Marks, and deduplicates cleanly against bound ItemSets,
 * Config Scorch/Intimidate/Unnerve/Exposure, and Fortification.
 */
export function applyPoe1AnimateGuardianBuffs(ctx: ApplyPoe1AnimateGuardianContext): void {
  const { build, playerDb, minionDb, enemyDb } = ctx;
  if (build.game !== 'poe1') return;
  if (build.config.rawInputs?.animateGuardianEnableBuffs === false) return;

  const agGem = findActiveAnimateGuardianGem(build);
  if (!agGem) return;

  const coveredGroups = new Set<Poe1AnimateGuardianExclusiveGroup>();
  const coveredNamesLower = new Set<string>();

  // 1. Dedicated bound `<ItemSet>` (`gem.skillMinionItemSet`), only when distinct from player's active ItemSet
  const activePlayerItemSetId = build.itemSets?.[build.activeItemSetIndex ?? 0]?.id;
  const boundSetId = agGem.skillMinionItemSet?.trim();
  const boundItemSet =
    boundSetId && build.itemSets && boundSetId !== activePlayerItemSetId
      ? build.itemSets.find((s) => s.id === boundSetId)
      : undefined;

  if (boundItemSet) {
    const agItems: Item[] = [];
    let agScorchEffectInc = 0;
    for (const slot of POE1_ANIMATE_GUARDIAN_SLOTS) {
      const itemId = boundItemSet.equipped[slot];
      const item = itemId ? build.items[itemId] : undefined;
      if (!item) continue;
      agItems.push(item);
      for (const line of [...(item.implicits ?? []), ...(item.explicits ?? [])]) {
        const mSc = line.trim().match(/^([\d.]+)% increased Effect of Scorch$/i);
        if (mSc) agScorchEffectInc += Number(mSc[1]);
      }
    }
    for (const item of agItems) {
      applyItemLinesFromAnimateGuardian(
        item,
        agScorchEffectInc,
        build,
        playerDb,
        minionDb,
        enemyDb,
        coveredGroups,
        coveredNamesLower,
      );
    }
  }

  // 2. Quick-toggle AG Equipment Presets (`rawInputs.activeAnimateGuardianItems`)
  const activePresetIds = parseCsvIds(build.config.rawInputs?.activeAnimateGuardianItems);
  const appliedGroups = new Set<Poe1AnimateGuardianExclusiveGroup>(coveredGroups);
  for (const rawId of activePresetIds) {
    const preset = findPoe1AnimateGuardianPreset(rawId);
    if (!preset) continue;
    if (appliedGroups.has(preset.exclusiveGroup)) continue;
    if (preset.canonicalItemName && coveredNamesLower.has(preset.canonicalItemName.toLowerCase())) {
      continue;
    }
    appliedGroups.add(preset.exclusiveGroup);
    applyAnimateGuardianPreset(preset.id, build, playerDb, minionDb, enemyDb);
  }
}

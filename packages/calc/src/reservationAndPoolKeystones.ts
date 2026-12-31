import { fromMechanic, hasRawSourceMod, sourceIds } from './modProvenance.js';
/** Pool-zeroing uniques, reservation keystones and resource conversions. */
import { type GameId, type Item, type PassiveNode } from '@webpob/core';
import { resolveItemEffectiveStats } from './localItem.js';
import { MECHANIC_SOURCE, ModDB } from './modDb.js';
import {
  collectCleanItemLines,
  mkMod,
  normalizeName,
  stripPobTags,
} from './reservationHelpers.js';

export interface PoolZeroingAndKeystoneContext {
  game: GameId;
  db: ModDB;
  allocatedNodes?: readonly PassiveNode[];
  equippedItems?: ReadonlyArray<{ slot: string; item: Item }>;
  socketedJewels?: ReadonlyArray<{ nodeId: number; jewel: Item } | Item>;
  /** Optional pre-resolved total local Energy Shield on equipped Armour items (for The Apostate). */
  armourItemsEnergyShield?: number;
  /** Optional minion Chaos Resistance % (for Fleshcrafter Life->ES conversion). */
  minionChaosResist?: number;
  /** Optional base max Attack Block chance before modifiers (default 75). */
  baseMaxBlockChance?: number;
  /** Optional passive tree version for the PoE 1 Versatile Combatant fallback. */
  treeVersion?: string;
  /** Optional raw Attack Block chance before cap (for Versatile Combatant overcap conversion). */
  rawAttackBlockChance?: number;
}

export interface PoolZeroingAndKeystoneResult {
  manaZeroed: boolean;
  energyShieldZeroed: boolean;
  bloodMagic: boolean;
  pyromanticPact: boolean;
  theAgnostic: boolean;
  dissolutionOfTheFlesh: boolean;
  immortalAmbition: boolean;
  mahuxotlsMachination: boolean;
  fleshcrafter: boolean;
  fleshcrafterMinionLifeConvertToEsPct: number;
  chaosInoculation: boolean;
  blackbraid: boolean;
  ghostwrithe: boolean;
  theApostate: boolean;
  scarredFaith: boolean;
  solipsism: boolean;
  noIntEsBonus: boolean;
  supremeEgo: boolean;
  versatileCombatant: boolean;
  glancingBlows: boolean;
  blockMultiplier: number;
  spellBlockMultiplier: number;
  versatileCombatantSpellBlockBonus: number;
  apostateConvertedArmourEs: number;
  appliedRules: string[];
}

export const ARMOUR_SLOTS_FOR_APOSTATE = new Set([
  'helmet',
  'body armour',
  'gloves',
  'boots',
  'weapon 2',
  'weapon 2 swap',
]);

export function applyPoe1VersatileCombatantCaps(db: ModDB, treeVersion?: string): void {
  const [major, minor] = (treeVersion ?? '').split(/[_.]/).map(Number);
  const legacyTree = major !== undefined && major > 0 && (major < 3 || (major === 3 && minor !== undefined && minor < 25));
  const penalty = legacyTree ? -25 : -10;
  const source = 'Keystone: Versatile Combatant (Maximum Block)';
  for (const name of ['BlockChanceMax', 'SpellBlockChanceMax']) {
    // A parsed line already encodes that tree's cap. Only the synthetic
    // maximum-block fallback needs to follow the selected version.
    const compiled = db.rawMods(name).some(mod => mod.type === 'BASE' &&
      (mod.sourceId !== undefined || mod.source !== source) && fromMechanic(mod, 'versatile combatant'));
    db.setDerivedBase({ ...mkMod(name, 'BASE', penalty, source),
      sourceId: sourceIds.versatileCaps, value: compiled ? 0 : penalty }, source);
  }
}

/**
 * Applies pool-zeroing (`Mana = 0`, `EnergyShield = 0`), Life/ES conversions, and endgame
 * Keystone / Unique defence rules for both PoE 1 and PoE 2, deduplicating against modifiers
 * already parsed into `db`.
 */
export function applyPoolZeroingAndKeystoneRules(
  ctx: PoolZeroingAndKeystoneContext,
): PoolZeroingAndKeystoneResult {
  const { game, db } = ctx;
  const allocatedNodes = ctx.allocatedNodes ?? [];
  const equippedItems = ctx.equippedItems ?? [];
  const jewelItems: Item[] = (ctx.socketedJewels ?? []).map((entry) =>
    'jewel' in entry ? entry.jewel : entry,
  );

  const nodeNames = new Set<string>();
  const allLines: string[] = [];

  for (const node of allocatedNodes) {
    if (node?.name?.en) {
      nodeNames.add(normalizeName(node.name.en));
    }
    for (const raw of node?.stats ?? []) {
      for (const part of raw.split(/\r?\n/)) {
        const clean = stripPobTags(part);
        if (clean) allLines.push(clean);
      }
    }
  }

  const equippedByName = new Map<string, Item>();
  for (const { item } of equippedItems) {
    if (!item) continue;
    equippedByName.set(normalizeName(item.name), item);
    allLines.push(...collectCleanItemLines(item));
  }

  const jewelByName = new Map<string, Item>();
  for (const jewel of jewelItems) {
    if (!jewel) continue;
    jewelByName.set(normalizeName(jewel.name), jewel);
    allLines.push(...collectCleanItemLines(jewel));
  }

  const hasNode = (name: string): boolean => nodeNames.has(name.toLowerCase());
  const hasEquipped = (name: string): boolean => equippedByName.has(name.toLowerCase());
  const hasItemOrJewel = (name: string): boolean =>
    equippedByName.has(name.toLowerCase()) || jewelByName.has(name.toLowerCase());
  const hasLine = (re: RegExp): boolean => allLines.some((l) => re.test(l));

  const appliedRules: string[] = [];

  if (game === 'poe1' && (hasNode('acrobatics') || db.flag('Acrobatics')) &&
      !db.flag('ConvertSpellSuppressionToSpellDodge')) {
    db.addMod(mkMod('ConvertSpellSuppressionToSpellDodge', 'FLAG', true, 'Keystone: Acrobatics'));
  }

  // PoB 2 #2681: Life recharge and disabling ES recharge are independent effects.
  // Keep the legacy EternalYouth parser flag as an alias for the replacement variant.
  if (game === 'poe2') {
    const replacesEsRecharge = db.flag('EternalYouth') || hasNode('eternal youth') ||
      hasLine(/^(?:Life Recharges instead of Energy Shield|Energy Shield Recharge instead applies to Life)$/i);
    if (replacesEsRecharge || hasLine(/^Life Recharges$/i)) {
      if (!db.flag('EnergyShieldRechargeAppliesToLife')) {
        db.addMod(mkMod('EnergyShieldRechargeAppliesToLife', 'FLAG', true, 'Life Recharge'));
      }
    }
    if (replacesEsRecharge && !db.flag('NoEnergyShieldRecharge')) {
      db.addMod(mkMod('NoEnergyShieldRecharge', 'FLAG', true, 'Keystone: Eternal Youth'));
    }
  }
  let manaZeroed = db.override('Mana') === 0;
  let energyShieldZeroed = db.override('EnergyShield') === 0;

  // --- 1. PoE 1 & PoE 2 Blood Magic ---
  const hasBloodMagicPoe1 =
    game === 'poe1' &&
    (hasNode('blood magic') ||
      hasLine(/^(?:Removes all mana|Skills Reserve Life instead of Mana|Blood Magic)$/i) ||
      db.flag('BloodMagic'));
  const hasBloodMagicPoe2 =
    game === 'poe2' &&
    (hasNode('blood magic') ||
      hasLine(/^(?:You have no Mana|Blood Magic)$/i) ||
      db.flag('BloodMagic'));
  const bloodMagic = hasBloodMagicPoe1 || hasBloodMagicPoe2;

  if (bloodMagic) {
    const src = 'Keystone: Blood Magic';
    if (db.override('Mana') !== 0) {
      db.addMod(mkMod('Mana', 'OVERRIDE', 0, src));
    }
    manaZeroed = true;
    if (!db.flag('BloodMagic')) {
      db.addMod(mkMod('BloodMagic', 'FLAG', true, src));
    }
    if (game === 'poe1') {
      // PoE 1 3.25+/3.30 Blood Magic grants 10% more maximum Life — only add if not already parsed from tree
      if (!hasRawSourceMod(db, 'Life', 'blood magic', 'MORE')) {
        db.addMod(mkMod('Life', 'MORE', 10, src));
      }
      appliedRules.push('PoE1:BloodMagic');
    } else {
      if (db.sum('BASE', 'ManaCostConvertToLife') === 0) {
        db.addMod(mkMod('ManaCostConvertToLife', 'BASE', 100, src));
      }
      appliedRules.push('PoE2:BloodMagic');
    }
  }

  // --- 2. PoE 2 Infernalist Pyromantic Pact ---
  // Note: Official PoB 2 preserves `output.Mana` (does NOT override Mana to 0 unless `Removes all Mana` is present).
  const pyromanticPact =
    hasNode('pyromantic pact') ||
    hasLine(/Maximum Mana is replaced by .*Maximum Infernal Flame/i);
  const poe2RemovesAllMana = game === 'poe2' && hasLine(/^Removes all Mana$/i);

  if (poe2RemovesAllMana) {
    if (db.override('Mana') !== 0) {
      db.addMod(mkMod('Mana', 'OVERRIDE', 0, 'Removes all Mana'));
    }
    manaZeroed = true;
  }

  if (pyromanticPact) {
    const src = 'Ascendancy: Pyromantic Pact';
    if (!db.flag('PyromanticPact')) {
      db.addMod(mkMod('PyromanticPact', 'FLAG', true, src));
    }
    appliedRules.push('PoE2:PyromanticPact');
  }

  // --- 3. The Agnostic (ES = 0) ---
  const theAgnostic =
    hasNode('the agnostic') ||
    hasLine(/^(?:The Agnostic|Maximum Energy Shield is 0)$/i);

  if (theAgnostic) {
    const src = 'Keystone: The Agnostic';
    if (db.override('EnergyShield') !== 0) {
      db.addMod(mkMod('EnergyShield', 'OVERRIDE', 0, src));
    }
    energyShieldZeroed = true;
    if (!db.flag('TheAgnostic')) {
      db.addMod(mkMod('TheAgnostic', 'FLAG', true, src));
    }
    appliedRules.push('TheAgnostic');
  }

  // --- 4. Dissolution of the Flesh (ES = 0 + more Maximum Life) ---
  const dissolutionJewel =
    jewelByName.get('dissolution of the flesh') ?? equippedByName.get('dissolution of the flesh');
  const dissolutionOfTheFlesh =
    Boolean(dissolutionJewel) ||
    hasLine(/Life that would be lost by taking Damage is instead Reserved/i);

  if (dissolutionOfTheFlesh) {
    const src = 'Unique: Dissolution of the Flesh';
    if (db.override('EnergyShield') !== 0) {
      db.addMod(mkMod('EnergyShield', 'OVERRIDE', 0, src));
    }
    energyShieldZeroed = true;
    if (!db.flag('DissolutionOfTheFlesh')) {
      db.addMod(mkMod('DissolutionOfTheFlesh', 'FLAG', true, src));
    }
    if (!db.flag('DamageInsteadReservesLife')) {
      db.addMod(mkMod('DamageInsteadReservesLife', 'FLAG', true, src));
    }
    if (dissolutionJewel && !hasRawSourceMod(db, 'Life', 'dissolution of the flesh', 'MORE')) {
      for (const line of collectCleanItemLines(dissolutionJewel)) {
        const m = line.match(/^(\d+)% more Maximum Life$/i);
        if (m) {
          db.addMod(mkMod('Life', 'MORE', Number(m[1]), src));
          break;
        }
      }
    }
    appliedRules.push('DissolutionOfTheFlesh');
  }

  // Generic "Removes all Energy Shield" catch-all (e.g. from custom/unique sources)
  if (!energyShieldZeroed && hasLine(/^(?:Removes all Energy Shield|Maximum Energy Shield is 0)$/i)) {
    db.addMod(mkMod('EnergyShield', 'OVERRIDE', 0, 'Removes all Energy Shield'));
    energyShieldZeroed = true;
    appliedRules.push('RemovesAllEnergyShield');
  }

  // --- 5. Chaos Inoculation ---
  const chaosInoculation =
    hasNode('chaos inoculation') ||
    hasLine(/^(?:Maximum Life becomes 1, Immune to Chaos Damage|Maximum Life is 1)$/i) ||
    (db.override('Life') === 1 && db.flag('ChaosImmune'));

  if (chaosInoculation) {
    const src = 'Keystone: Chaos Inoculation';
    if (db.override('Life') !== 1) {
      db.addMod(mkMod('Life', 'OVERRIDE', 1, src));
    }
    if (!db.flag('ChaosImmune')) {
      db.addMod(mkMod('ChaosImmune', 'FLAG', true, src));
    }
    if (!db.flag('ChaosInoculation')) {
      db.addMod(mkMod('ChaosInoculation', 'FLAG', true, src));
    }
    appliedRules.push('ChaosInoculation');
  }

  // --- 6. Mahuxotl's Machination & Immortal Ambition ---
  const mahuxotlItem = equippedByName.get("mahuxotl's machination");
  const mahuxotlsMachination = Boolean(mahuxotlItem);
  const mahuxotlHasPoe1Bundle =
    mahuxotlsMachination &&
    (game === 'poe1' ||
      collectCleanItemLines(mahuxotlItem!).some((l) => /^Immortal Ambition$/i.test(l)));

  const immortalAmbition =
    hasNode('immortal ambition') ||
    hasLine(/^Immortal Ambition$/i) ||
    hasEquipped('soul tether') ||
    mahuxotlHasPoe1Bundle;

  if (mahuxotlsMachination) {
    const src = "Unique: Mahuxotl's Machination";
    if (!db.flag('MahuxotlsMachination')) {
      db.addMod(mkMod('MahuxotlsMachination', 'FLAG', true, src));
    }
    if (mahuxotlHasPoe1Bundle) {
      if (!db.flag('CorruptedSoul')) {
        db.addMod(mkMod('CorruptedSoul', 'FLAG', true, src));
      }
      if (db.sum('BASE', 'LifeAsExtraES') === 0) {
        db.addMod(mkMod('LifeAsExtraES', 'BASE', 15, src));
      }
      if (db.sum('BASE', 'EleTakenAsChaos') === 0) {
        db.addMod(mkMod('EleTakenAsChaos', 'BASE', 50, src));
      }
      if (!hasRawSourceMod(db, 'ChaosResistMax', "mahuxotl's machination", 'BASE') && !hasRawSourceMod(db, 'ChaosResistMax', 'divine flesh', 'BASE')) {
        db.addMod(mkMod('ChaosResistMax', 'BASE', 5, src));
      }
      if (!db.flag('EternalYouth')) {
        db.addMod(mkMod('EternalYouth', 'FLAG', true, src));
      }
      if (!db.flag('EverlastingSacrifice')) {
        db.addMod(mkMod('EverlastingSacrifice', 'FLAG', true, src));
      }
      if (!db.flag('VaalPact')) {
        db.addMod(mkMod('VaalPact', 'FLAG', true, src));
      }
    }
    appliedRules.push('MahuxotlsMachination');
  }

  if (immortalAmbition) {
    const src = 'Keystone: Immortal Ambition';
    if (!db.flag('ImmortalAmbition')) {
      db.addMod(mkMod('ImmortalAmbition', 'FLAG', true, src));
    }
    if (!db.flag('NoEsRecharge')) {
      db.addMod(mkMod('NoEsRecharge', 'FLAG', true, src));
    }
    if (!db.flag('NoEsRegen')) {
      db.addMod(mkMod('NoEsRegen', 'FLAG', true, src));
    }
    if (!db.flag('Overleech')) {
      db.addMod(mkMod('Overleech', 'FLAG', true, src));
    }
    if (!db.flag('EnergyShieldStartsAtZero')) {
      db.addMod(mkMod('EnergyShieldStartsAtZero', 'FLAG', true, src));
    }
    appliedRules.push('ImmortalAmbition');
  }

  // --- 7. Fleshcrafter (Minions Convert 2% Max Life to ES per 1% Chaos Res; >=50% -> 100%) ---
  const fleshcrafter =
    hasEquipped('fleshcrafter') ||
    hasLine(/Minions Convert \d+% of their Maximum Life to Maximum Energy Shield per 1% Chaos Resistance/i);
  let fleshcrafterMinionLifeConvertToEsPct = 0;

  if (fleshcrafter) {
    const src = 'Unique: Fleshcrafter';
    if (!db.flag('Fleshcrafter')) {
      db.addMod(mkMod('Fleshcrafter', 'FLAG', true, src));
    }
    if (!db.flag('MinionChaosDoesNotBypassEs')) {
      db.addMod(mkMod('MinionChaosDoesNotBypassEs', 'FLAG', true, src));
    }
    if (!db.flag('MinionHitsIgnoreEleRes')) {
      db.addMod(mkMod('MinionHitsIgnoreEleRes', 'FLAG', true, src));
    }
    const effectiveMinionChaosRes = ctx.minionChaosResist ?? db.sum('BASE', 'MinionChaosResist');
    fleshcrafterMinionLifeConvertToEsPct = Math.max(
      0,
      Math.min(100, Math.round(effectiveMinionChaosRes * 2)),
    );
    if (fleshcrafterMinionLifeConvertToEsPct > 0 && !hasRawSourceMod(db, 'MinionLifeConvertToES', 'fleshcrafter', 'BASE')) {
      db.addMod(mkMod('MinionLifeConvertToES', 'BASE', fleshcrafterMinionLifeConvertToEsPct, src));
    }
    if (fleshcrafterMinionLifeConvertToEsPct >= 100) {
      db.addMod(mkMod('FleshcrafterMinionsZeroLife', 'FLAG', true, src));
    }
    appliedRules.push('Fleshcrafter');
  }

  // --- 8. PoE 2 Blackbraid (Armour applies to Elemental Damage) ---
  const blackbraidItem = equippedByName.get('blackbraid');
  const blackbraid = Boolean(blackbraidItem);
  if (blackbraid) {
    const src = 'Unique: Blackbraid';
    if (!db.flag('Blackbraid')) {
      db.addMod(mkMod('Blackbraid', 'FLAG', true, src));
    }
    let parsedPct = 0;
    for (const line of collectCleanItemLines(blackbraidItem!)) {
      const m = line.match(/^\+?(\d+)% of Armour also applies to Elemental Damage/i);
      if (m) {
        parsedPct += Number(m[1]);
      }
    }
    const desiredPct = parsedPct > 0 ? parsedPct : 100;
    const existingEle = db.sum('BASE', ['ArmourAppliesToEle', 'ArmourAppliesToElementalPct']);
    if (existingEle < desiredPct) {
      db.addMod(mkMod('ArmourAppliesToEle', 'BASE', desiredPct - existingEle, src));
    }
    appliedRules.push('Blackbraid');
  }

  // --- 9. Ghostwrithe (Life Converted to Energy Shield, respecting CI) ---
  const ghostwritheItem = equippedByName.get('ghostwrithe');
  const ghostwrithe = Boolean(ghostwritheItem);
  if (ghostwrithe) {
    const src = 'Unique: Ghostwrithe';
    if (!db.flag('Ghostwrithe')) {
      db.addMod(mkMod('Ghostwrithe', 'FLAG', true, src));
    }
    let convPct = 0;
    for (const line of collectCleanItemLines(ghostwritheItem!)) {
      const m = line.match(/^(\d+)% of Maximum Life Converted to Energy Shield$/i);
      if (m) {
        convPct += Number(m[1]);
      }
    }
    if (convPct === 0) convPct = 50;
    if (!chaosInoculation && db.sum('BASE', 'LifeConvertToES') === 0) {
      db.addMod(mkMod('LifeConvertToES', 'BASE', convPct, src));
    }
    appliedRules.push('Ghostwrithe');
  }

  // --- 10. The Apostate (Gain Maximum Life instead of Maximum ES from Equipped Armour Items) ---
  const theApostate =
    hasEquipped('the apostate') ||
    hasLine(/^Gain Maximum Life instead of Maximum Energy Shield from Equipped Armour Items$/i);
  let apostateConvertedArmourEs = 0;

  if (theApostate) {
    const src = 'Unique: The Apostate';
    const alreadyHasConvertFlag = db.flag('ConvertArmourESToLife');
    if (!db.flag('TheApostate')) {
      db.addMod(mkMod('TheApostate', 'FLAG', true, src));
    }
    if (!alreadyHasConvertFlag) {
      db.addMod(mkMod('ConvertArmourESToLife', 'FLAG', true, src));
    }
    if (ctx.armourItemsEnergyShield !== undefined) {
      apostateConvertedArmourEs = Math.max(0, Math.round(ctx.armourItemsEnergyShield));
    } else {
      let sum = 0;
      for (const { slot, item } of equippedItems) {
        if (!ARMOUR_SLOTS_FOR_APOSTATE.has(slot.trim().toLowerCase())) continue;
        const resolved = resolveItemEffectiveStats(item, game);
        sum += resolved.armourStats?.energyShield ?? 0;
      }
      apostateConvertedArmourEs = Math.max(0, Math.round(sum));
    }
    // When `ConvertArmourESToLife` is already in `db` (parsed from The Apostate by engine.ts gear
    // loading) and no explicit `armourItemsEnergyShield` override was passed, engine.ts performs the
    // exact local-armour ES -> Life conversion once at pool evaluation — do not double-add here.
    const deferToEngineConvert =
      alreadyHasConvertFlag && ctx.armourItemsEnergyShield === undefined;
    if (
      !deferToEngineConvert &&
      apostateConvertedArmourEs > 0 &&
      !hasRawSourceMod(db, 'Life', 'the apostate', 'BASE')
    ) {
      db.addMod(mkMod('Life', 'BASE', apostateConvertedArmourEs, src));
      db.addMod(mkMod('EnergyShield', 'BASE', -apostateConvertedArmourEs, src));
    }
    appliedRules.push('TheApostate');
  }

  // --- 11. PoE 2 Scarred Faith ---
  const scarredFaith =
    hasNode('scarred faith') ||
    hasLine(/You cannot Recover Energy Shield to above Armour/i) ||
    db.flag('ScarredFaith');

  if (scarredFaith) {
    const src = 'Keystone: Scarred Faith';
    if (!db.flag('ScarredFaith')) {
      db.addMod(mkMod('ScarredFaith', 'FLAG', true, src));
    }
    if (!db.flag('NoEsRecharge')) {
      db.addMod(mkMod('NoEsRecharge', 'FLAG', true, src));
    }
    if (!db.flag('NoEsRegen')) {
      db.addMod(mkMod('NoEsRegen', 'FLAG', true, src));
    }
    if (!db.flag('EsRecoveryCappedByArmour')) {
      db.addMod(mkMod('EsRecoveryCappedByArmour', 'FLAG', true, src));
    }
    appliedRules.push('ScarredFaith');
  }

  // --- 12. Solipsism (`Intelligence provides no inherent bonus to Energy Shield` -> `NoIntEsBonus`) ---
  const solipsism =
    hasNode('solipsism') ||
    hasLine(/^Intelligence provides no (?:inherent )?bonus to Energy Shield$/i) ||
    db.flag('NoIntEsBonus') ||
    db.flag('NoIntBonusToES');
  let noIntEsBonus = db.flag('NoIntEsBonus') || db.flag('NoIntBonusToES');

  if (solipsism) {
    const src = 'Keystone: Solipsism';
    if (!db.flag('Solipsism')) {
      db.addMod(mkMod('Solipsism', 'FLAG', true, src));
    }
    if (!db.flag('NoIntEsBonus')) {
      db.addMod(mkMod('NoIntEsBonus', 'FLAG', true, src));
    }
    if (!db.flag('NoIntBonusToES')) {
      db.addMod(mkMod('NoIntBonusToES', 'FLAG', true, src));
    }
    noIntEsBonus = true;
    appliedRules.push('Solipsism');
  }

  // --- 13. Supreme Ego ---
  const supremeEgo =
    hasNode('supreme ego') ||
    hasLine(/^Auras from your Skills can only affect you$/i) ||
    db.flag('SupremeEgo');

  if (supremeEgo) {
    const src = 'Keystone: Supreme Ego';
    if (!db.flag('SupremeEgo')) {
      db.addMod(mkMod('SupremeEgo', 'FLAG', true, src));
    }
    if (!db.flag('SelfAurasOnlyAffectYou')) {
      db.addMod(mkMod('SelfAurasOnlyAffectYou', 'FLAG', true, src));
    }
    if (!db.flag('SupremeEgoAuraEffectPer2PctMana')) {
      db.addMod(mkMod('SupremeEgoAuraEffectPer2PctMana', 'FLAG', true, src));
    }
    if (!hasRawSourceMod(db, 'AuraManaReservation', 'supreme ego', 'MORE')) {
      db.addMod(mkMod('AuraManaReservation', 'MORE', 40, src));
    }
    appliedRules.push('SupremeEgo');
  }

  // --- 14. Glancing Blows (PoE 1: BlockChance * 2, SpellBlockChance * 2) ---
  const hasExplicitDoubleBlockLine = hasLine(/^Chance to Block Attack Damage is doubled$/i);
  const glancingBlows =
    hasNode('glancing blows') ||
    hasExplicitDoubleBlockLine ||
    hasItemOrJewel('glancing blows') ||
    db.flag('GlancingBlows');
  let blockMultiplier = 1;
  let spellBlockMultiplier = 1;

  if (glancingBlows) {
    const src = 'Keystone: Glancing Blows';
    if (!db.flag('GlancingBlows')) {
      db.addMod(mkMod('GlancingBlows', 'FLAG', true, src));
    }
    if (game === 'poe1' || hasExplicitDoubleBlockLine) {
      if (!hasRawSourceMod(db, 'BlockChance', 'glancing blows', 'MORE')) {
        db.addMod(mkMod('BlockChance', 'MORE', 100, src));
      }
      if (!hasRawSourceMod(db, 'SpellBlockChance', 'glancing blows', 'MORE')) {
        db.addMod(mkMod('SpellBlockChance', 'MORE', 100, src));
      }
      if (db.override('DamageTakenFromBlockedHits') === null) {
        db.addMod(mkMod('DamageTakenFromBlockedHits', 'OVERRIDE', 65, src));
      }
      blockMultiplier = 2;
      spellBlockMultiplier = 2;
      appliedRules.push('PoE1:GlancingBlows');
    } else {
      if (!db.flag('EvadeChanceUnlucky')) {
        db.addMod(mkMod('EvadeChanceUnlucky', 'FLAG', true, src));
      }
      if (!db.flag('DeflectChanceLucky')) {
        db.addMod(mkMod('DeflectChanceLucky', 'FLAG', true, src));
      }
      appliedRules.push('PoE2:GlancingBlows');
    }
  }

  // Cancel pre-seeded inherent Dual Wielding block if `NoInherentBlock` came from gear/cluster/config after tree collection.
  if (game === 'poe1' && db.flag('NoInherentBlock')) {
    const dwInherentBlock = db
      .calcStat('BlockChance')
      .sources.filter(
        (s) =>
          s.type === 'BASE' &&
          typeof s.value === 'number' &&
          (s.sourceId === undefined ? s.source === 'Dual Wielding' || s.source === 'Dual Wielding (Doubled)'
            : s.sourceId === MECHANIC_SOURCE.dualWieldBlock),
      )
      .reduce((sum, s) => sum + Number(s.value), 0);
    const alreadyCancelled = db
      .calcStat('BlockChance')
      .sources.some((s) => s.type === 'BASE' && (s.sourceId === undefined
        ? s.source === 'Dual Wielding (NoInherentBlock)' : s.sourceId === MECHANIC_SOURCE.cancelDualWieldBlock));
    if (dwInherentBlock > 0 && !alreadyCancelled) {
      db.addMod({ ...mkMod('BlockChance', 'BASE', -dwInherentBlock, 'Dual Wielding (NoInherentBlock)'),
        sourceId: MECHANIC_SOURCE.cancelDualWieldBlock });
    }
  }

  // --- 15. Versatile Combatant (-10% max Attack/Spell block; +2% Spell Block per 1% Overcapped Attack Block) ---
  const versatileCombatant =
    hasNode('versatile combatant') ||
    hasLine(/Chance to Block Spell Damage for each \d+% Overcapped Chance to Block Attack Damage/i) ||
    db.flag('VersatileCombatant');
  let versatileCombatantSpellBlockBonus = 0;

  if (versatileCombatant) {
    const src = 'Keystone: Versatile Combatant';
    if (!db.flag('VersatileCombatant')) {
      db.addMod(mkMod('VersatileCombatant', 'FLAG', true, src));
    }
    if (game === 'poe1') {
      applyPoe1VersatileCombatantCaps(db, ctx.treeVersion);
    } else {
      if (!hasRawSourceMod(db, 'BlockChanceMax', 'versatile combatant', 'BASE')) {
        db.addMod(mkMod('BlockChanceMax', 'BASE', -10, src));
      }
      if (!hasRawSourceMod(db, 'SpellBlockChanceMax', 'versatile combatant', 'BASE')) {
        db.addMod(mkMod('SpellBlockChanceMax', 'BASE', -10, src));
      }
    }
    const maxAttackBlock = Math.min(
      90,
      Math.max(0, (ctx.baseMaxBlockChance ?? 75) + Math.round(db.sum('BASE', 'BlockChanceMax'))),
    );
    const rawAttackBlock = ctx.rawAttackBlockChance ?? db.calcStat('BlockChance').total;
    const overcap = Math.max(0, (game === 'poe2' ? Math.round(rawAttackBlock) : Math.floor(rawAttackBlock + 1e-6)) - maxAttackBlock);
    if (overcap > 0) {
      const bonus = overcap * (game === 'poe1' ? db.max('VersatileCombatantRatio') || 2 : 2);
      if (!hasRawSourceMod(db, 'SpellBlockChance', 'versatile combatant', 'BASE')) {
        versatileCombatantSpellBlockBonus = bonus;
        db.addMod(mkMod('SpellBlockChance', 'BASE', versatileCombatantSpellBlockBonus, src));
      } else if (game === 'poe2') {
        versatileCombatantSpellBlockBonus = bonus;
      }
    }
    appliedRules.push('VersatileCombatant');
  }

  return {
    manaZeroed,
    energyShieldZeroed,
    bloodMagic,
    pyromanticPact,
    theAgnostic,
    dissolutionOfTheFlesh,
    immortalAmbition,
    mahuxotlsMachination,
    fleshcrafter,
    fleshcrafterMinionLifeConvertToEsPct,
    chaosInoculation,
    blackbraid,
    ghostwrithe,
    theApostate,
    scarredFaith,
    solipsism,
    noIntEsBonus,
    supremeEgo,
    versatileCombatant,
    glancingBlows,
    blockMultiplier,
    spellBlockMultiplier,
    versatileCombatantSpellBlockBonus,
    apostateConvertedArmourEs,
    appliedRules,
  };
}

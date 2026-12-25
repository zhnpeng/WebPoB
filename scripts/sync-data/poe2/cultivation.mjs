// Incursion2MutatedUniqueModsClient lists eligible originals globally.
// These per-item choices use the Cultivated Uniques listings, reconciled
// with the live 1.0.1 table. Keep distinct IDs for identical stat text.
const choices = {
  "Apep's Supremacy": [
    'VaalChaosResistance1', 'VaalLifeRegenerationRatePercentage', 'VaalPoisonEffectWhilePoisoned',
  ],
  "Atziri's Acuity": [
    'VaalAddedMaximumEnergyShield', 'VaalIncreasedLifePercent', 'VaalChanceToBleed',
    'VaalLifeLeechAmount', 'VaalCriticalStrikeChanceIfNoCriticalStrikeDealtRecently', 'VaalManaCostEfficiency1',
    'VaalPercentOfLeechIsInstant', 'VaalDamageLifeRecoup', 'VaalBleedMagnitude',
    'VaalLifeRegenerationRatePercentage2',
  ],
  "Atziri's Contempt": [
    'VaalIncreasedWeaponElementalDamagePercent', 'VaalLocalBaseCriticalStrikeChance', 'VaalTreatResistsAsInvertedChance',
    'VaalProjectileForkChanceIfMeleeRecently',
  ],
  "Atziri's Disdain": [
    'VaalDamageRemovedFromManaBeforeLife', 'VaalMaximumLifeIncreasePercent', 'VaalPercentDamageGoesToMana',
  ],
  "Atziri's Rule": [
    'VaalSpellChanceToFireTwoAdditionalProjectiles1', 'VaalLifeCostEfficiency2', 'VaalMaximumLifeConvertedToEnergyShield2',
    'VaalSpellDamageLifeLeech', 'GlobalCorruptedSpellSkillLevel1',
  ],
  "Atziri's Splendour": [
    'VaalSkillCostEfficiency2', 'VaalLocalSoulCoreEffect', 'VaalAtziriSplendourArmour1',
    'VaalAtziriSplendourEvasion1', 'VaalAtziriSplendourEnergyShield1', 'VaalLocalSoulCoreAlsoGainBenefitsFromBoots',
    'VaalLocalSoulCoreAlsoGainBenefitsFromGloves', 'VaalLocalSoulCoreAlsoGainBenefitsFromHelmet',
  ],
  "Atziri's Step": [
    'VaalGlobalDeflectionRatingWhileMoving', 'VaalLocalEvasionRating2', 'VaalGlancingBlows',
  ],
  "Belly of the Beast": [
    'VaalLifeFlaskChargePercentGeneration', 'VaalGlobalFlaskLifeRecovery', 'VaalLifeLeechFromThorns',
    'VaalLocalPhysicalDamageReductionRating2',
  ],
  "Bloodbarrier": [
    'VaalIncreasedStunThreshold', 'VaalDamageTakenGainedAsLife', 'VaalMaximumLifeIncreasePercent2',
  ],
  "Constricting Command": [
    'VaalAttackDamageWhileSurrounded', 'VaalLifeRegenerationWhileSurrounded', 'VaalLocalPhysicalDamageReductionRating1',
    'VaalSurroundedAreaOfEffect1',
  ],
  "Cornathaum": [
    'VaalLocalArmourAndEnergyShield', 'VaalGoldFoundIncrease1', 'VaalLightRadiusModifiersApplyToAreaOfEffect',
  ],
  "Corona of the Red Sun": [
    'VaalGlobalIncreaseMinionSpellSkillGemLevel', 'VaalPresenceRadius2', 'VaalLocalPhysicalDamageReductionRating',
    'VaalLifeLeechAmount1',
  ],
  "Coward's Legacy": [
    'VaalLifeRegenerationOnLowLife', 'VaalBeltIncreasedFlaskChargesGained', 'VaalEvasionOnLowLife',
  ],
  "Demon Stitcher": [
    'VaalSkillCostEfficiency', 'VaalMaximumLifeConvertedToEnergyShield', 'VaalSpellLifeCostPercent',
    'VaalArcaneSurgeEffect', 'VaalSelfSacrificedGainedAsEnergyShield1',
  ],
  "Doryani's Prototype": [
    'VaalLightningResistancePenetration', 'VaalLightningResistance', 'VaalElementalPenetrationBelowZero',
    'VaalLocalPhysicalDamageReductionRating3',
  ],
  "Dream Fragments": [
    'VaalDamageRemovedFromManaBeforeLife', 'VaalIceCrystalMaximumLife', 'VaalMaximumManaOnKillPercent',
    'VaalVolatilityDamageTakenAsColdPercent',
  ],
  "Drillneck": [
    'VaalProjectileSpeed', 'VaalEvasionRatingPercentWhileSprinting', 'VaalAdditionalArrowPierce',
  ],
  "Flesh Crucible": [
    'VaalRandomKeystoneFromTable', 'VaalVivisectionPriceDamage', 'VaalVivisectionPriceDefences',
    'VaalVivisectionPriceLife', 'VaalVivisectionPriceMana', 'VaalVivisectionPriceMovementSpeed',
    'VaalVivisectionPriceSpirit',
  ],
  "Glimpse of Chaos": [
    'VaalLocalEnegyShield', 'VaalChaosDamagePercentage', 'VaalColdDamagePercentage',
    'VaalLightningDamagePercentage', 'VaalFireDamagePercentage', 'VaalChaosResistance',
  ],
  "Goldshaper": [
    'VaalGoldFoundIncrease2', 'VaalUnaffectedByPoison1', 'VaalChaosResistance2',
    'VaalGainChaosWithAttacks1', 'VaalArmourAppliesToChaos1',
  ],
  "Greed's Embrace": [
    'VaalPresenceRadius', 'VaalAttackDamageWhileSurrounded', 'VaalGoldFoundIncrease',
  ],
  "Hateforge": [
    'VaalIncreasedAttackSpeed', 'VaalMaximumRagePerGlorySkillUsed', 'VaalMaxRageFromRageOnHitChance',
  ],
  "Idle Hands": [
    'VaalManaLeechPermyriad', 'VaalMaximumManaIncreasePercent', 'VaalManaCostEfficiency',
    'VaalEnergyOnFullMana',
  ],
  "Ligurium Talisman": [
    'VaalSelfSacrificedGainedAsEnergyShield1', 'VaalMaximumLifeConvertedToEnergyShield3', 'VaalLifeCostEfficiency4',
  ],
  "Mahuxotl's Machination": [
    'VaalEnergyShieldDelay1', 'VaalArmourAppliesToElementalDamage',
  ],
  "Mask of the Stitched Demon": [
    'VaalLocalEnergyShield2', 'VaalIncreasedLife1', 'VaalAllAttributes',
  ],
  "Plaguefinger": [
    'VaalGlobalChaosGemLevel', 'VaalGlobalChanceToBlindOnHit', 'VaalPoisonEffect',
    'VaalPoisonEffectOnNonPoisoned',
  ],
  "Powertread": [
    'VaalCriticalStrikeMultiplierIfConsumedPowerChargeRecently', 'VaalIncreasedPowerChargeDuration', 'VaalChanceToGainAdditionalPowerCharge',
  ],
  "Quatl's Molt": [
    'VaalIncreasedChaosDamage', 'VaalDeflectDamageTakenRecoupedAsLife', 'VaalPoisonStackCount',
    'VaalDeflectDamageTaken',
  ],
  "Quecholli": [
    'VaalAreaOfEffectIfKilledRecently', 'VaalAftershockChance', 'VaalPercentageStrength',
    'VaalLocalPhysicalDamage1',
  ],
  "Rathpith Globe": [
    'VaalLifeCostEfficiency', 'VaalSpellAilmentEffectPerLife', 'VaalSpellCriticalChancePerMana',
    'VaalSpellDamagePerMana', 'VaalDamageOverTimeAndDecayPerLife1', 'VaalMinionDamageAndCritPerLife1',
  ],
  "Rearguard": [
    'VaalLocalEvasionRating1', 'VaalSurroundedAreaOfEffect', 'VaalIncreasedAttackSpeed1',
    'VaalGlobalDeflectionRating', 'VaalLocalEvasionRating', 'VaalIncreasedAttackSpeed',
  ],
  "Redflare Conduit": [
    'VaalLocalIncreasedEvasionAndEnergyShield', 'VaalManaGainedOnPowerChargeConsumption', 'VaalGainPowerChargesNotLostRecently',
    'VaalReducedShockEffectOnSelf',
  ],
  "Rise of the Phoenix": [
    'VaalBurningEnemiesExplodeChance', 'VaalIgniteChanceIncrease', 'VaalGlobalFireGemLevel',
    'VaalLifeRegenerationRatePercentageWhileIgnited',
  ],
  "Saitha's Spear": [
    'VaalFireExposureOnHit', 'VaalIgniteChanceIncrease1', 'VaalLocalPhysicalDamagePercent',
    'VaalGlobalFireGemLevel', 'VaalCullingStrikeLocalVsBleeding', 'VaalIgniteEffect',
    'VaalGlobalFireGemLevel1', 'VaalElementalExposureEffectOnHitWithMagnitude',
  ],
  "Seed of Cataclysm": [
    'VaalCastSpeedIfCriticalStrikeDealtRecently', 'VaalVolatilityOnCritChance', 'VaalSpellsFire8AdditionalProjectileChance',
  ],
  "Serpent's Egg": [
    'VaalChanceToGainAdditionalRandomCharge', 'VaalChargeDuration', 'VaalChargeChanceToNotConsume',
  ],
  "Serpent's Lesson": [
    'VaalLocalEnergyShield1', 'VaalDamageTakenGoesToLifeManaESPercent', 'VaalDamageRemovedFromManaBeforeLifeWhileNotLowMana',
  ],
  "Shackles of the Wretched": [
    'VaalCurseEffectiveness', 'VaalFreezeDuration', 'VaalIgniteEffect1',
    'VaalShockEffect', 'VaalChillEffect', 'VaalDamagePerCurse',
    'VaalReflectElementalAilmentsToSelf',
  ],
  "Snakebite": [
    'VaalPoisonDurationIfConsumedFrenzyChargeRecently', 'VaalReducedPoisonDuration', 'VaalRecoverLifeOnKillingPoisonedEnemyPerPoison',
  ],
  "Snakepit": [
    'VaalSpellChanceToFireTwoAdditionalProjectiles', 'VaalManaCostEfficiency3', 'VaalEnergyGeneration',
    'VaalSpellSkillProjectileSpeed', 'VaalChanceToNotConsumeInfusion',
  ],
  "Soul Mantle": [
    'VaalAttackAndCastSpeedOnPlacingTotem', 'VaalTotemDamagePerCurseOnSelf', 'VaalTotemDuration',
    'VaalBaseSpirit1', 'VaalLocalEnergyShield3',
  ],
  "Soul Tether": [
    'VaalEnergyShieldRecoveryRate', 'VaalLifeDegenerationPercentGracePeriod', 'VaalIncreasedLifeLeechRate',
    'VaalZealotsOath',
  ],
  "Tetzlapokal's Desire": [
    'VaalEnergyShieldRechargeRatePer4Strength', 'VaalMaximumLifeConvertedToEnergyShield1', 'VaalIncreasedLife',
  ],
  "The Adorned": [
    'VaalPhysicalDamagePercent', 'VaalCorruptedRareJewelModEffect', 'VaalFireDamagePercentage1',
    'VaalColdDamagePercentage1', 'VaalLightningDamagePercentage1', 'VaalIncreasedChaosDamage1',
    'VaalIncreasedArmourForJewel', 'VaalIncreasedEvasionForJewel', 'VaalIncreasedEnergyShieldForJewel',
    'VaalMinionDamage',
  ],
  "The Covenant": [
    'VaalLifeCostEfficiency1', 'VaalMaximumLifeIncreasePercent1', 'VaalLifeRegenerationRatePercentage1',
  ],
  "The Flesh Poppet": [
    'VaalLocalCriticalStrikeChance', 'VaalLocalPhysicalDamage', 'VaalDamageAsExtraFire',
  ],
  "The Vertex": [
    'VaalPercentageAllAttributes', 'VaalManaCostEfficiency2', 'VaalAilmentChance',
    'VaalCurseGemLevel', 'VaalGlobalSkillGemLevel', 'VaalGlobalSkillGemQuality',
    'VaalBaseSpirit',
  ],
  "Viper's Pledge": [
    'VaalLifeRegenerationRatePercentage3', 'VaalProjectileSpeed1', 'VaalIncreasedLifePercent2',
    'VaalBleedMagnitude1', 'VaalIncreasedLife2', 'VaalLifeCostEfficiency3',
    'VaalIncreasedAttackSpeed2', 'VaalLocalPhysicalDamage2', 'VaalLocalPhysicalDamage3',
    'VaalGainSoulEaterStackOnHit1',
  ],
  "Zalatl's Ire": [
    'VaalLightningFreezes', 'VaalPerfectTimingWindow', 'VaalDamageAsExtraLightningAgainstFrozenEnemies',
    'VaalDamageAsExtraLightning', 'VaalLightningExposureOnHit',
  ],
  "Zerphi's Genesis": [
    'VaalBeltIncreasedCharmChargesGained', 'VaalBeltFlaskLifeRecovery', 'VaalCharmChargeGeneration',
    'VaalRemoveBleedOnLifeFlaskUse',
  ],
  "Zerphi's Serape": [
    'VaalPresenceRadius1', 'VaalLocalEnergyShield', 'VaalGainSoulEaterStackOnHit',
    'VaalSkillCostEfficiency1', 'UnaffectedByBleed1', 'VaalPowerFrenzyOrEnduranceChargeOnKill',
  ],
};

/** Match raw rolls before interpolation. PoB wraps some single stats across
 * adjacent lines, and one client stat can also emit several explicit lines. */
export function applyCultivation(uniques, mods, originals) {
  const originalLines = new Set();
  for (const lines of originals.values()) {
    for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j <= lines.length; j++) originalLines.add(lines.slice(i, j).join(' '));
    }
  }
  const byId = new Map(mods.map(mod => [mod.id, mod]));
  const used = new Set();
  for (const [name, ids] of Object.entries(choices)) {
    const entry = uniques.find(u => u.en === name);
    if (!entry) throw new Error(`Missing Vaal Unique: ${name}`);
    const mods = ids.map(id => 'UniqueMutated' + id);
    for (const id of mods) {
      if (!byId.has(id)) throw new Error(`Missing Cultivated modifier: ${id}`);
      used.add(id);
    }
    if (name === 'The Adorned') {
      const raw = byId.get('UniqueMutatedVaalCorruptedRareJewelModEffect').s.join(' ');
      const rolled = raw.replace('(3-29)', '16');
      const legacy = entry.variants.find(v => v.en.startsWith('Pre 0.4.0'));
      entry.variants = [
        { id: '1', en: 'Uncultivated', zh: '未培育', zhTw: '未栽培', variant: 1, variantGroups: { 1: 1 }, e: entry.e, er: entry.er },
        { id: 'cultivated', en: 'Cultivated (Rare Jewel Effect)', zh: '已培育（稀有珠宝效果）', zhTw: '已栽培（稀有珠寶效果）',
          variant: 2, variantGroups: { 1: 2 }, e: [rolled], er: [raw],
          modTags: { [raw]: 'mutatedunique_vaal', [rolled]: 'mutatedunique_vaal' } },
        legacy,
      ];
    }
    for (const selection of [entry, ...(entry.variants ?? [])]) {
      const mutatable = (selection.er ?? selection.e).flatMap((line, index) => {
        const tags = selection.modTags?.[line] ?? entry.modTags?.[line];
        if (tags?.split(',').includes('unmutatable')) return [];
        // The jewel catalog stores a resolved keystone and penalty, rather
        // than the client's numeric keystone index and penalty ranges.
        if (name === 'Flesh Crucible' && originals.has('UniqueRandomKeystoneFromTable1')) return [index];
        return originalLines.has(line) ? [index] : [];
      });
      if (selection === entry && !mutatable.length) throw new Error(`No eligible explicit on ${name}`);
      selection.cultivated = { mods, mutatable };
    }
  }
  if (used.size !== 231 || Object.keys(choices).length !== 52) throw new Error('Incomplete Vaal Unique pools');
}

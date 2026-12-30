import {
  MANIFOLD_MASTER_NODE_ID,
  KeywordFlag,
  ModFlag,
  type BuildConfig,
  type ItemRarity,
  type ModType,
  type PassiveNode,
} from '@webpob/core';
import type { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import type {
  AscendancyNotableDescriptor,
  AscendancyPostLifeContext,
  AscendancySupportColors,
} from '../ascendancyMods.js';

export const POE2_SUPPORTED_ASCENDANCY_NOTABLES: readonly AscendancyNotableDescriptor[] = [
  // 1.0: these effects are emitted by the normal passive-line parser, including
  // Cadigan's local body-armour PerStat tags. Do not inject them again by name.
  { game: 'poe2', ascendancy: 'Assassin', name: "Reaper's Touch", phase: 'pre' },
  { game: 'poe2', ascendancy: 'Assassin', name: 'Lethal Venom', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Assassin', name: 'Dark Fortune', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Infiltrator', name: 'Expert Planning', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Infiltrator', name: 'Leave No Trace', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Infiltrator', name: 'Stolen Sight', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Infiltrator', name: 'Perfect Crime', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Infiltrator', name: "Target: Cadigan's Forge", phase: 'pre' },
  { game: 'poe2', ascendancy: 'Knight', name: 'Lead the Crusade', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Knight', name: 'Honourbound', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Knight', name: 'Righteous Bastion', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Master at Arms', name: 'Manifold Master', phase: 'pre' },
  // PoE 2 Ascendancies (24 notables across 10 ascendancies)
  { game: 'poe2', ascendancy: 'Titan', name: 'Hulking Form', phase: 'small-passive' },
  { game: 'poe2', ascendancy: 'Invoker', name: 'Lead me through Grace...', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Invoker', name: '...and Protect me from Harm', phase: 'both' },
  { game: 'poe2', ascendancy: 'Blood Mage', name: 'Sunder the Flesh', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Blood Mage', name: 'Gore Spike', phase: 'post-life' },
  { game: 'poe2', ascendancy: 'Blood Mage', name: 'Crimson Power', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Infernalist', name: "Beidat's Hand", phase: 'post-life' },
  { game: 'poe2', ascendancy: 'Infernalist', name: "Beidat's Will", phase: 'post-life' },
  { game: 'poe2', ascendancy: 'Infernalist', name: "Beidat's Gaze", phase: 'post-life' },
  { game: 'poe2', ascendancy: 'Infernalist', name: 'Altered Flesh', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Deadeye', name: 'Gathering Winds', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Deadeye', name: 'Point Blank', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Deadeye', name: 'Endless Munitions', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Stormweaver', name: 'Force of Will', phase: 'both' },
  { game: 'poe2', ascendancy: 'Stormweaver', name: 'Constant Gale', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Lich', name: 'Soulless Form', phase: 'both' },
  { game: 'poe2', ascendancy: 'Lich', name: 'Eldritch Empowerment', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Gemling Legionnaire', name: 'Enhanced Effectiveness', phase: 'both' },
  { game: 'poe2', ascendancy: 'Gemling Legionnaire', name: 'Gem Studded', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Gemling Legionnaire', name: 'Integrated Efficiency', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Amazon', name: 'Critical Strike', phase: 'both' },
  { game: 'poe2', ascendancy: 'Amazon', name: 'Predatory Instinct', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Ritualist', name: 'Unfurled Finger', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Ritualist', name: 'Mystic Attunement', phase: 'pre' },
  { game: 'poe2', ascendancy: 'Smith of Kitava', name: 'Coal Stoker', phase: 'post-life' },
  { game: 'poe2', ascendancy: 'Smith of Kitava', name: 'Forged in Flame', phase: 'post-life' },
  { game: 'poe2', ascendancy: 'Smith of Kitava', name: "Smith's Masterwork", phase: 'pre' },
] as const;

function addMod(
  db: ModDB,
  name: string,
  type: ModType,
  value: number | boolean | string,
  source: string,
  flags = 0,
  keywordFlags = 0,
): void {
  db.addMod({ name, type, value, flags, keywordFlags, source });
}

function hasSourceMod(db: ModDB, statName: string, sourceSubstring: string): boolean {
  const lower = sourceSubstring.toLowerCase();
  return db
    .calcStat(statName)
    .sources.some((entry) => entry.source.toLowerCase().includes(lower));
}

function hasRawSourceMod(db: ModDB, statName: string, sourceSubstring: string): boolean {
  const lower = sourceSubstring.toLowerCase();
  for (const [key, list] of db.entriesByPrefix(statName)) {
    if (key !== statName) continue;
    for (const mod of list) {
      if (mod.source.toLowerCase().includes(lower)) return true;
    }
  }
  return false;
}

function hasRawSourceModMatching(
  db: ModDB,
  statName: string,
  sourceSubstring: string,
  type: ModType,
  value: number,
): boolean {
  const lower = sourceSubstring.toLowerCase();
  for (const [key, list] of db.entriesByPrefix(statName)) {
    if (key !== statName) continue;
    for (const mod of list) {
      if (
        mod.type === type &&
        mod.value === value &&
        mod.source.toLowerCase().includes(lower)
      ) {
        return true;
      }
    }
  }
  return false;
}

function hasPerStatMod(
  db: ModDB,
  statName: string,
  perStat: string,
  sourceSubstring?: string,
): boolean {
  const lower = sourceSubstring?.toLowerCase();
  for (const [key, list] of db.entriesByPrefix(statName)) {
    if (key !== statName) continue;
    for (const mod of list) {
      if (lower && !mod.source.toLowerCase().includes(lower)) continue;
      if (mod.tags?.some((t) => t.type === 'PerStat' && t.stat === perStat)) {
        return true;
      }
    }
  }
  return false;
}

function extractNumberFromStats(stats: readonly string[] | undefined, pattern: RegExp, fallback: number): number {
  if (!stats) return fallback;
  for (const line of stats) {
    const match = line.match(pattern);
    if (match && match[1]) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return fallback;
}

function isBossOrUniqueContext(config?: Partial<BuildConfig>): boolean {
  // Default to true when config/enemyIsBoss is omitted so standalone Boss/Unique calculations work cleanly.
  return config?.enemyIsBoss !== 'None';
}

export function applyPoe2PreStatAscendancies(
  db: ModDB,
  nodes: Map<string, PassiveNode>,
  allocatedNodes: readonly PassiveNode[],
  bodyEs: number,
  bodyEva: number,
  config?: Partial<BuildConfig>,
  supportColors?: AscendancySupportColors,
  bodyArmourRarity?: ItemRarity,
  connectedNotableCount?: number,
  allEnabledSupportColors?: AscendancySupportColors,
  treeVersion?: string,
  overriddenNodeIds?: ReadonlySet<number>,
): void {
  // Maximum one Coin buff, independent of Titan's small-passive effect.
  if (db.flag('HasProsperoHulkingForm')) {
    const source = "Prospero's Coin: Hulking Form";
    addMod(db, 'Life', 'INC', 7, source);
    addMod(db, 'DamageGainAsPhysical', 'BASE', 10, source);
    addMod(db, 'AreaOfEffect', 'INC', 10, source, ModFlag.Attack);
  }

  // --- PoE 2 Invoker ---
  const leadMe = nodes.get('lead me through grace...');
  if (leadMe) {
    const src = 'Ascendancy: Lead me through Grace...';
    const esDivisor = extractNumberFromStats(leadMe.stats, /every (\d+) (?:Item )?Energy Shield/i, 8);
    const evaDivisor = extractNumberFromStats(leadMe.stats, /every (\d+) (?:Item )?Evasion Rating/i, 20);
    const bonusSpirit = Math.floor(bodyEs / esDivisor) + Math.floor(bodyEva / evaDivisor);
    if (bonusSpirit > 0 && !hasRawSourceMod(db, 'Spirit', 'lead me through grace')) {
      addMod(db, 'Spirit', 'BASE', bonusSpirit, src);
    }
    addMod(db, 'NoSpiritFromEquipment', 'FLAG', true, src);
  }

  if (nodes.has('...and protect me from harm')) {
    const src = 'Ascendancy: ...and Protect me from Harm';
    if (!hasRawSourceMod(db, 'Evasion', 'protect me from harm')) {
      addMod(db, 'Evasion', 'MORE', -35, src);
    }
    addMod(db, 'EvasionAppliesToArmourPdr', 'FLAG', true, src);
  }

  // --- PoE 2 Blood Mage ---
  if (nodes.has('sunder the flesh')) {
    const src = 'Ascendancy: Sunder the Flesh';
    addMod(db, 'SpellBaseCritOverride', 'OVERRIDE', 15, src, ModFlag.Spell);
  }

  if (nodes.has('crimson power') && bodyEs > 0 && db.sum('BASE', 'LifePerBodyEsPct') === 0) {
    addMod(db, 'Life', 'BASE', Math.floor(bodyEs), 'Ascendancy: Crimson Power');
  }

  // --- PoE 2 Infernalist ---
  if (nodes.has('altered flesh')) {
    const src = 'Ascendancy: Altered Flesh';
    addMod(db, 'ColdTakenAsFire', 'BASE', 20, src);
    addMod(db, 'LightningTakenAsFire', 'BASE', 20, src);
    addMod(db, 'PhysTakenAsChaos', 'BASE', 20, src);
  }

  // --- PoE 2 Deadeye ---
  if (nodes.has('gathering winds')) {
    const src = 'Ascendancy: Gathering Winds';
    addMod(db, 'HasTailwind', 'FLAG', true, src);
    // PoE 2 Tailwind (CalcSetup.lua:1013-1017): +2% Attack/Cast Speed INC, +1% MoveSpeed INC, +1% DeflectEffect INC, +10% Evasion INC per stack (cap 10).
    // Only inject here for standalone unit tests (config === undefined) or explicit buffTailwind; engine.ts applies multiplierTailwind globally without double-counting.
    const hasEngineStacks = Number(config?.rawInputs?.multiplierTailwind ?? 0) > 0;
    const tailwindStacks =
      config === undefined || (config.buffTailwind === true && !hasEngineStacks) ? 10 : 0;
    if (tailwindStacks > 0) {
      addMod(db, 'Speed', 'INC', 2 * tailwindStacks, src, ModFlag.Attack);
      addMod(db, 'Speed', 'INC', 2 * tailwindStacks, src, ModFlag.Cast);
      addMod(db, 'MovementSpeed', 'INC', tailwindStacks, src);
      addMod(db, 'DeflectEffect', 'INC', tailwindStacks, src);
      addMod(db, 'Evasion', 'INC', tailwindStacks * 10, src);
    }
  }

  if (nodes.has('point blank')) {
    addMod(db, 'PointBlank', 'FLAG', true, 'Ascendancy: Point Blank');
  }

  if (nodes.has('far shot')) {
    const src = 'Ascendancy: Far Shot';
    if (!db.flag('FarShot')) {
      addMod(db, 'FarShot', 'FLAG', true, src);
    }
    if (!hasRawSourceMod(db, 'Damage', 'far shot')) {
      if (config === undefined) {
        addMod(db, 'Damage', 'MORE', 20, src, ModFlag.Projectile | ModFlag.Hit);
      } else {
        db.addMod({
          name: 'Damage',
          type: 'MORE',
          value: 20,
          flags: ModFlag.Projectile | ModFlag.Hit,
          keywordFlags: 0,
          source: src,
          tags: [{ type: 'Condition', var: 'DistanceRamp:35:0,70:1' }],
        });
      }
    }
  }

  if (nodes.has('endless munitions')) {
    if (!hasRawSourceMod(db, 'ProjectileCount', 'endless munitions')) {
      addMod(db, 'ProjectileCount', 'BASE', 1, 'Ascendancy: Endless Munitions');
    }
  }

  // --- PoE 2 Pathfinder ---
  if (nodes.has('overwhelming toxicity')) {
    const src = 'Ascendancy: Overwhelming Toxicity';
    addMod(db, 'PoisonCanStack', 'FLAG', true, src);
    addMod(db, 'DoublePoisonStacks', 'FLAG', true, src);
  }

  // --- PoE 2 Invoker ---
  if (nodes.has('sunder my enemies...')) {
    addMod(db, 'CritIgnoresNonNegativeEleRes', 'FLAG', true, 'Ascendancy: Sunder my Enemies...');
  }

  // --- PoE 2 Oracle ---
  if (nodes.has('forced outcome')) {
    addMod(db, 'InevitableCriticalHits', 'FLAG', true, 'Ascendancy: Forced Outcome');
  }

  // --- PoE 2 Shaman ---
  if (nodes.has('turning of the seasons')) {
    const src = 'Ascendancy: Turning of the Seasons';
    if (!hasSourceMod(db, 'ExposureInPresence', 'turning of the seasons')) {
      addMod(db, 'ExposureInPresence', 'FLAG', true, src);
    }
    if (!hasSourceMod(db, 'DamageGainAsFire', 'turning of the seasons')) {
      const eachEle = 10 / 3;
      addMod(db, 'DamageGainAsFire', 'BASE', eachEle, src);
      addMod(db, 'DamageGainAsCold', 'BASE', eachEle, src);
      addMod(db, 'DamageGainAsLightning', 'BASE', eachEle, src);
    }
  }

  // --- PoE 2 Infernalist ---
  if (nodes.has('bringer of flame')) {
    addMod(db, 'AllDamageCanIgnite', 'FLAG', true, 'Ascendancy: Bringer of Flame');
  }

  // --- PoE 2 Stormweaver ---
  // PoE 2 1.0.1 merged Shaper of Winter into Shaper of Storms before the 1_0 tree export updated.
  const shaperOfStorms = nodes.get('shaper of storms');
  if (
    shaperOfStorms &&
    treeVersion?.startsWith('1_') &&
    !overriddenNodeIds?.has(shaperOfStorms.id)
  ) {
    const src = 'Ascendancy: Shaper of Storms';
    if (!db.flag('AllDamageContributesToShock')) {
      addMod(db, 'AllDamageContributesToShock', 'FLAG', true, src);
    }
    if (!db.flag('AllDamageContributesToChill')) {
      addMod(db, 'AllDamageContributesToChill', 'FLAG', true, src);
    }
  }

  if (nodes.has('constant gale')) {
    const src = 'Ascendancy: Constant Gale';
    addMod(db, 'HasArcaneSurge', 'FLAG', true, src);
    addMod(db, 'Condition:AffectedByArcaneSurge', 'FLAG', true, src);
    // PoE 2 Arcane Surge (ConfigOptions.lua:925): 15% INC Cast Speed & 20% INC Mana Regeneration Rate scaled by ArcaneSurgeEffect.
    // Set ArcaneSurgeCastSpeed/ManaRegen MAX so engine.ts evaluates exact PoE 2 values without double-counting;
    // inject directly when config === undefined (standalone unit tests without engine.ts).
    addMod(db, 'ArcaneSurgeCastSpeed', 'MAX', 15, src);
    addMod(db, 'ArcaneSurgeManaRegen', 'MAX', 20, src);
    if (config === undefined) {
      const asEff = Math.max(0, 1 + db.sum('INC', ['ArcaneSurgeEffect', 'BuffEffectOnSelf']) / 100);
      addMod(db, 'Speed', 'INC', 15 * asEff, src, ModFlag.Spell);
      addMod(db, 'ManaRegen', 'INC', 20 * asEff, src);
    }
  }

  if (nodes.has('force of will')) {
    const src = 'Ascendancy: Force of Will';
    if (!hasSourceMod(db, 'DamageTakenFromManaBeforeLife', 'force of will')) {
      addMod(db, 'DamageTakenFromManaBeforeLife', 'BASE', 20, src);
    }
  }

  // --- PoE 2 Lich ---
  if (nodes.has('soulless form')) {
    const src = 'Ascendancy: Soulless Form';
    addMod(db, 'NoInherentManaRegen', 'FLAG', true, src);
    addMod(db, 'DamageBypassEs', 'BASE', 10, src);
  }

  if (nodes.has('eldritch empowerment')) {
    const src = 'Ascendancy: Eldritch Empowerment';
    addMod(db, 'EldritchEmpowerment', 'FLAG', true, src);
    if (!hasRawSourceMod(db, 'Damage', 'eldritch empowerment')) {
      db.addMod({
        name: 'Damage',
        type: 'MORE',
        value: 30,
        flags: ModFlag.Spell,
        keywordFlags: 0,
        source: src,
        tags: [{ type: 'Condition', var: 'EldritchEmpowermentSacrifice' }],
      });
    }
  }

  if (nodes.has('price of power')) {
    addMod(db, 'PriceOfPowerSpellMore', 'BASE', 40, 'Ascendancy: Price of Power');
  }

  if (nodes.has('necromantic conduit')) {
    const src = 'Ascendancy: Necromantic Conduit';
    for (const name of ['Poe2UnholyMight', 'MinionUnholyMight']) {
      db.addMod({ name, type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: src,
        tags: [{ type: 'Condition', var: 'LowMana', neg: true }] });
    }
  }

  // --- PoE 2 Gemling Legionnaire ---
  if (nodes.has('enhanced effectiveness')) {
    const src = 'Ascendancy: Enhanced Effectiveness';
    addMod(db, 'DoubleAttributeBonuses', 'FLAG', true, src);
  }

  if (nodes.has('advanced thaumaturgy')) {
    addMod(db, 'GemlingQuality', 'FLAG', true, 'Ascendancy: Advanced Thaumaturgy');
  }

  if (nodes.has('adaptive capability')) {
    addMod(
      db,
      'GemAttributeRequirementsSatisfiedByHighestAttribute',
      'FLAG',
      true,
      'Ascendancy: Adaptive Capability',
    );
  }

  if (nodes.has('crystalline potential')) {
    const src = 'Ascendancy: Crystalline Potential';
    if (!hasRawSourceMod(db, 'GemQuality:all', 'crystalline potential')) {
      addMod(db, 'GemQuality:all', 'BASE', 10, src);
    }
  }

  if (nodes.has('gem studded')) {
    const src = 'Ascendancy: Gem Studded';
    addMod(db, 'GemStudded', 'FLAG', true, src);
    const parsedGemStuddedMods = db.entriesByPrefix('').some(([, mods]) => mods.some((mod) =>
      /gem studded|30996/i.test(mod.source) && mod.tags?.some((tag) =>
        tag.type === 'Condition' && /^MostNumerous(?:Red|Green|Blue)SocketedSupports$/.test(tag.var)),
    ));
    if (!parsedGemStuddedMods) {
      const colors = allEnabledSupportColors ?? supportColors;
      const red = Math.max(0, colors?.red ?? 0);
      const green = Math.max(0, colors?.green ?? 0);
      const blue = Math.max(0, colors?.blue ?? 0);
      const maxCount = Math.max(red, green, blue);
      if (maxCount > 0) {
        const condition = (color: string) => ({ type: 'Condition' as const, var: `MostNumerous${color}SocketedSupports` });
        if (red === maxCount) {
          db.setCondition('MostNumerousRedSocketedSupports', true);
          db.addMod({ name: 'NoExtraDamageFromCrits', type: 'FLAG', value: true, flags: 0, keywordFlags: 0, source: src, tags: [condition('Red')] });
          db.addMod({ name: 'ReduceCritExtraDamage', type: 'BASE', value: 100, flags: 0, keywordFlags: 0, source: src, tags: [condition('Red')] });
        }
        if (blue === maxCount) {
          db.setCondition('MostNumerousBlueSocketedSupports', true);
          db.addMod({ name: 'Cost', type: 'MORE', value: -30, flags: 0, keywordFlags: 0, source: src, tags: [condition('Blue')] });
        }
        if (green === maxCount) {
          db.setCondition('MostNumerousGreenSocketedSupports', true);
          db.addMod({ name: 'MovementSpeedPenalty', type: 'MORE', value: -40, flags: 0, keywordFlags: 0, source: src, tags: [condition('Green')] });
        }
      }
    }
  }

  if (nodes.has('integrated efficiency') && !['SkillDamageIncreasedPerRedSupport',
    'SkillSpeedIncreasedPerGreenSupport', 'SkillCritChanceIncreasedPerBlueSupport'].some((name) => db.flag(name))) {
    const src = 'Ascendancy: Integrated Efficiency';
    const red = Math.max(0, supportColors?.red ?? 0);
    const green = Math.max(0, supportColors?.green ?? 0);
    const blue = Math.max(0, supportColors?.blue ?? 0);
    if (red > 0) {
      addMod(db, 'Damage', 'INC', red * 20, src);
    }
    if (green > 0) {
      addMod(db, 'Speed', 'INC', green * 6, src, ModFlag.Attack);
      addMod(db, 'Speed', 'INC', green * 6, src, ModFlag.Spell);
    }
    if (blue > 0) {
      addMod(db, 'CritChance', 'INC', blue * 20, src);
    }
  }

  // --- PoE 2 Amazon ---
  if (nodes.has('critical strike')) {
    addMod(db, 'ExcessAccuracyToCrit', 'FLAG', true, 'Ascendancy: Critical Strike', ModFlag.Attack);
  }

  if (nodes.has('penetrate')) {
    addMod(db, 'AmazonPenetrateWeaponAccPct', 'BASE', 25, 'Ascendancy: Penetrate');
  }

  if (nodes.has('predatory instinct') && Boolean(config?.rawInputs?.conditionEnemyOpenWeakness)) {
    addMod(db, 'Damage', 'MORE', 50, 'Ascendancy: Predatory Instinct');
  }

  if (nodes.has('stalking panther')) {
    addMod(db, 'StalkingPanther', 'FLAG', true, 'Ascendancy: Stalking Panther');
  }

  // --- PoE 2 Master at Arms ---
  if (allocatedNodes.some(node => node.id === MANIFOLD_MASTER_NODE_ID) || nodes.has('manifold master')) {
    addMod(db, 'AdditionalWeaponSet', 'FLAG', true, 'Ascendancy: Manifold Master');
  }

  // --- PoE 2 Ritualist ---
  if (nodes.has('unfurled finger')) {
    const src = 'Ascendancy: Unfurled Finger';
    addMod(db, 'ExtraRingSlot', 'BASE', 1, src);
    addMod(db, 'HasExtraRingSlot', 'FLAG', true, src);
  }

  if (nodes.has('mystic attunement')) {
    const src = 'Ascendancy: Mystic Attunement';
    addMod(db, 'RingEffect', 'INC', 25, src);
    addMod(db, 'AmuletEffect', 'INC', 25, src);
  }

  // --- PoE 2 Disciple of Varashta ---
  if (nodes.has('instruments of power')) {
    if (!hasRawSourceMod(db, 'EffectOfBonusesFromFocus', 'instruments of power')) {
      addMod(db, 'EffectOfBonusesFromFocus', 'INC', -50, 'Ascendancy: Instruments of Power');
    }
  }

  // --- PoE 2 Smith of Kitava ---
  if (bodyArmourRarity === 'NORMAL') {
    for (const node of allocatedNodes) {
      if (!node?.stats || node.stats.length === 0) continue;
      const src = `Ascendancy: ${node.name?.en ?? 'Smith of Kitava'}`;
      for (const rawLine of node.stats) {
        const mGrant = rawLine.trim().match(/^Body Armour grants\s+(.+)$/i);
        if (!mGrant) continue;
        const inner = mGrant[1]!.trim();
        const mArmApply = inner.match(
          /^\+?(\d+)% of Armour also applies to (Elemental|Fire|Cold|Lightning|Chaos) Damage$/i,
        );
        if (mArmApply) {
          const val = Number(mArmApply[1]);
          const kind = mArmApply[2]!.toLowerCase();
          if (kind === 'elemental') addMod(db, 'ArmourAppliesToEle', 'BASE', val, src);
          else if (kind === 'chaos') addMod(db, 'ArmourAppliesToChaos', 'BASE', val, src);
          else addMod(db, `ArmourAppliesTo${kind[0]!.toUpperCase()}${kind.slice(1)}DamageTaken`, 'BASE', val, src);
          continue;
        }
        const mArmFull = inner.match(
          /^Armour also applies to (Elemental|Fire|Cold|Lightning|Chaos) Damage taken from Hits$/i,
        );
        if (mArmFull) {
          const kind = mArmFull[1]!.toLowerCase();
          if (kind === 'elemental') addMod(db, 'ArmourAppliesToEle', 'BASE', 100, src);
          else if (kind === 'chaos') addMod(db, 'ArmourAppliesToChaos', 'BASE', 100, src);
          else addMod(db, `ArmourAppliesTo${kind[0]!.toUpperCase()}${kind.slice(1)}DamageTaken`, 'BASE', 100, src);
          continue;
        }
        const normalizedInner = inner.replace(/^regenerate\b/i, 'Regenerate');
        const parsed = parseModLines([normalizedInner], src, { game: 'poe2' });
        if (parsed.length > 0) {
          db.addMods(parsed);
        }
      }
    }
  }
}

function applyBeidatNotable(
  db: ModDB,
  node: PassiveNode,
  maxLife: number,
  defaultStat: 'Mana' | 'EnergyShield' | 'Spirit',
  defaultDivisor: number,
  sourceName: string,
): void {
  const nodeName = node.name.en;
  if (!hasRawSourceMod(db, 'LifeReservedPct', nodeName)) {
    addMod(db, 'LifeReservedPct', 'BASE', 25, sourceName);
  }
  let targetStat: 'Mana' | 'EnergyShield' | 'Spirit' = defaultStat;
  let divisor = defaultDivisor;

  for (const line of node.stats ?? []) {
    const match = line.match(/\+1 to (?:Maximum )?(Energy Shield|Mana|Spirit) per (\d+) Maximum Life/i);
    if (match && match[1] && match[2]) {
      const statToken = match[1].toLowerCase();
      if (statToken === 'energy shield') targetStat = 'EnergyShield';
      else if (statToken === 'mana') targetStat = 'Mana';
      else if (statToken === 'spirit') targetStat = 'Spirit';
      const parsedDivisor = Number(match[2]);
      if (Number.isFinite(parsedDivisor) && parsedDivisor > 0) divisor = parsedDivisor;
      break;
    }
  }

  if (
    hasRawSourceMod(db, targetStat, nodeName) ||
    hasPerStatMod(db, targetStat, 'Life', nodeName)
  ) {
    return;
  }

  const bonus = Math.floor(Math.max(0, maxLife) / divisor);
  if (bonus > 0) {
    addMod(db, targetStat, 'BASE', bonus, sourceName);
  }
}

export function applyPoe2PostLifeAscendancies(
  input: AscendancyPostLifeContext,
  nodes: Map<string, PassiveNode>,
  str: number,
  dex: number,
  int: number,
  maxLife: number,
  maxMana: number,
): void {
  const { db } = input;

  // --- Blood Mage: Gore Spike ---
  const goreSpike = nodes.get('gore spike');
  if (
    goreSpike &&
    maxLife > 0 &&
    !hasRawSourceMod(db, 'CritMultiplier', 'gore spike') &&
    !hasRawSourceMod(db, 'CritDamageBonusInc', 'gore spike') &&
    !hasPerStatMod(db, 'CritDamageBonusInc', 'Life', 'gore spike') &&
    !hasPerStatMod(db, 'CritMultiplier', 'Life', 'gore spike')
  ) {
    const divisor = extractNumberFromStats(goreSpike.stats, /per (\d+) (?:current |maximum )?Life/i, 40);
    const critBonus = Math.floor(maxLife / divisor);
    if (critBonus > 0) {
      addMod(db, 'CritMultiplier', 'BASE', critBonus, 'Ascendancy: Gore Spike');
    }
  }

  // --- Infernalist: Beidat's Hand / Will / Gaze ---
  const beidatHand = nodes.get("beidat's hand");
  if (beidatHand) {
    applyBeidatNotable(db, beidatHand, maxLife, 'Mana', 8, "Ascendancy: Beidat's Hand");
  }

  const beidatWill = nodes.get("beidat's will");
  if (beidatWill) {
    applyBeidatNotable(db, beidatWill, maxLife, 'Spirit', 25, "Ascendancy: Beidat's Will");
  }

  const beidatGaze = nodes.get("beidat's gaze");
  if (beidatGaze) {
    applyBeidatNotable(db, beidatGaze, maxLife, 'EnergyShield', 8, "Ascendancy: Beidat's Gaze");
  }

  // --- Invoker: ...and Protect me from Harm (Evasion -> Armour PDR equivalence) ---
  if (nodes.has('...and protect me from harm')) {
    const eva = Math.max(0, Math.round(input.evasion ?? db.calcStat('Evasion').total));
    if (eva > 0) {
      addMod(db, 'ArmourEquivFromEvasion', 'BASE', eva, 'Ascendancy: ...and Protect me from Harm');
    }
  }

  // --- Stormweaver: Force of Will (+1% Arcane Surge effect per 15 Max Mana, PoE 2 v0.1/v0.2 only) ---
  // In PoE 2 v0.3–v0.5 Force of Will was reworked to "per ten percent missing Mana" (0 at full mana).
  const forceOfWillNode = nodes.get('force of will');
  if (forceOfWillNode && maxMana > 0) {
    const fowStats = forceOfWillNode.stats ?? [];
    const hasPerMaxManaArcaneSurge =
      fowStats.length === 0 ||
      fowStats.some((s) => /arcane surge.*per\s+\d+\s+maximum\s+mana/i.test(s));
    if (hasPerMaxManaArcaneSurge) {
      const perManaDiv = Math.max(
        1,
        extractNumberFromStats(fowStats, /per\s+(\d+)\s+maximum\s+mana/i, 15),
      );
      const arcaneSurgeEffect = Math.floor(maxMana / perManaDiv);
      if (arcaneSurgeEffect > 0) {
        addMod(db, 'ArcaneSurgeEffect', 'INC', arcaneSurgeEffect, 'Ascendancy: Force of Will');
      }
    }
  }

  // --- Lich: Soulless Form (Mana regen = 6% of Max Life per second) ---
  const soullessForm = nodes.get('soulless form');
  if (soullessForm && maxLife > 0) {
    const pct = extractNumberFromStats(soullessForm.stats, /equal to (\d+(?:\.\d+)?)% of maximum Life/i, 6);
    const manaRegenBase = Math.round(maxLife * (pct / 100) * 10) / 10;
    if (manaRegenBase > 0) {
      addMod(db, 'ManaRegen', 'BASE', manaRegenBase, 'Ascendancy: Soulless Form');
    }
  }

  // --- Gemling Legionnaire: Enhanced Effectiveness (Double inherent attribute bonuses) ---
  // PoE 2 base inherent bonuses: Str 2 Life/pt (1 with Giant's Blood), Dex 6 Acc/pt, Int 2 Mana/pt -> doubled.
  if (nodes.has('enhanced effectiveness') && !db.flag('NoAttributeBonuses') && !db.flag('SupremeOstentation')) {
    const src = 'Ascendancy: Enhanced Effectiveness';
    if (str > 0 && !db.flag('NoStrLifeBonus')) {
      const strLifePerPt = db.flag('StrLifeHalved') ? 1 : 2;
      addMod(db, 'Life', 'BASE', Math.floor(str * strLifePerPt), src);
    }
    if (dex > 0 && !db.flag('NoDexAccuracyBonus')) {
      addMod(db, 'Accuracy', 'BASE', Math.floor(dex * 6), src);
    }
    if (int > 0 && !db.flag('NoIntManaBonus')) {
      addMod(db, 'Mana', 'BASE', Math.floor(int * 2), src);
    }
  }

  // --- Gemling Legionnaire: Thaumaturgical Infusion ---
  // +1% to Maximum Fire/Lightning/Cold Resistance per 3 Red/Green/Blue Support Gems Socketed
  if (nodes.has('thaumaturgical infusion')) {
    const src = 'Ascendancy: Thaumaturgical Infusion';
    const mults = db.getEvalContext().multipliers;
    const redGems = Math.max(0, mults.RedSupportGems ?? mults.StrengthMoteSkillCount ?? 0);
    const greenGems = Math.max(0, mults.GreenSupportGems ?? mults.DexterityMoteSkillCount ?? 0);
    const blueGems = Math.max(0, mults.BlueSupportGems ?? mults.IntelligenceMoteSkillCount ?? 0);
    const fireBonus = Math.floor(redGems / 3);
    const lightBonus = Math.floor(greenGems / 3);
    const coldBonus = Math.floor(blueGems / 3);
    if (fireBonus > 0 && !hasRawSourceMod(db, 'FireResistMax', 'thaumaturgical infusion')) {
      addMod(db, 'FireResistMax', 'BASE', fireBonus, src);
    }
    if (lightBonus > 0 && !hasRawSourceMod(db, 'LightningResistMax', 'thaumaturgical infusion')) {
      addMod(db, 'LightningResistMax', 'BASE', lightBonus, src);
    }
    if (coldBonus > 0 && !hasRawSourceMod(db, 'ColdResistMax', 'thaumaturgical infusion')) {
      addMod(db, 'ColdResistMax', 'BASE', coldBonus, src);
    }
  }

  // --- Smith of Kitava: Forged in Flame & Coal Stoker ---
  if (nodes.has('forged in flame')) {
    applyFireMaxResistConversion(db, 'Ascendancy: Forged in Flame');
  }
  if (nodes.has('coal stoker')) {
    applyFireResistHalfConversion(db, 'Ascendancy: Coal Stoker');
  }

  // --- Amazon: Critical Strike (Excess Attack Hit Chance -> Base Crit Chance at 25%) ---
  // Matches upstream PoB 2 CalcDefence.lua:37-38 (`round(rawChance)`) + Blinded 20% less Enemy Evasion.
  if (nodes.has('critical strike')) {
    const acc = Math.max(0, input.accuracy ?? db.calcStat('Accuracy').total);
    let enemyEva = Math.max(1, input.config?.enemyEvasion ?? 500);
    if (
      Boolean(input.config?.rawInputs?.conditionEnemyBlinded) ||
      db.flag('Condition:EnemyBlinded')
    ) {
      enemyEva = Math.max(1, Math.round(enemyEva * 0.8));
    }
    const rawHitChance = Math.round(((acc * 1.25) / (acc + enemyEva * 0.3)) * 100);
    const excessHit = Math.max(0, rawHitChance - 100);
    const extraBaseCrit = Math.round(excessHit * 0.25 * 100) / 100;
    if (extraBaseCrit > 0) {
      addMod(db, 'BaseCritChance', 'BASE', extraBaseCrit, 'Ascendancy: Critical Strike', ModFlag.Attack);
    }
  }
}

function countSourceValuePairs(
  list: ReadonlyArray<{ source: string; type: ModType; value: number | string }>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of list) {
    if (entry.type !== 'BASE' || typeof entry.value !== 'number') continue;
    const key = `${entry.source}\0${entry.value}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function applyFireMaxResistConversion(db: ModDB, src: string): void {
  const fireMaxSources = db.calcStat('FireResistMax').sources;
  const coldCounts = countSourceValuePairs(db.calcStat('ColdResistMax').sources);
  const lightCounts = countSourceValuePairs(db.calcStat('LightningResistMax').sources);

  let nonSharedFireMaxMods = 0;
  for (const entry of fireMaxSources) {
    if (entry.type !== 'BASE' || typeof entry.value !== 'number') continue;
    if (entry.source === 'Base') continue;
    const key = `${entry.source}\0${entry.value}`;
    const cRem = coldCounts.get(key) ?? 0;
    const lRem = lightCounts.get(key) ?? 0;
    if (cRem > 0 && lRem > 0) {
      coldCounts.set(key, cRem - 1);
      lightCounts.set(key, lRem - 1);
      continue;
    }
    nonSharedFireMaxMods += entry.value;
  }

  if (nonSharedFireMaxMods !== 0) {
    addMod(db, 'ColdResistMax', 'BASE', nonSharedFireMaxMods, src);
    addMod(db, 'LightningResistMax', 'BASE', nonSharedFireMaxMods, src);
  }
}

function applyFireResistHalfConversion(db: ModDB, src: string): void {
  const fireSources = db.calcStat('FireResist').sources;
  const coldCounts = countSourceValuePairs(db.calcStat('ColdResist').sources);
  const lightCounts = countSourceValuePairs(db.calcStat('LightningResist').sources);

  let nonAllEleFireMods = 0;
  for (const entry of fireSources) {
    if (entry.type !== 'BASE' || typeof entry.value !== 'number') continue;
    if (entry.source === 'Campaign Penalty' || entry.source === 'Base') continue;
    const key = `${entry.source}\0${entry.value}`;
    const cRem = coldCounts.get(key) ?? 0;
    const lRem = lightCounts.get(key) ?? 0;
    if (cRem > 0 && lRem > 0) {
      coldCounts.set(key, cRem - 1);
      lightCounts.set(key, lRem - 1);
      continue;
    }
    nonAllEleFireMods += entry.value;
  }

  const converted = Math.trunc(nonAllEleFireMods * 0.5);
  if (converted !== 0) {
    addMod(db, 'ColdResist', 'BASE', converted, src);
    addMod(db, 'LightningResist', 'BASE', converted, src);
  }
}

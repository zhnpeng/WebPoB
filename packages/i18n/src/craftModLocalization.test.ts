import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { localizeStatLine, normalizeStatLineToEn, normalizeStatLineToPoe2En } from './normalizer.js';
import { toTraditionalZh } from './traditional.js';

interface CatalogFamily {
  id: string;
  pool: string;
  tiers: { id: string; template: string }[];
}

function readCatalog(game: 'poe1' | 'poe2'): CatalogFamily[] {
  const file = path.resolve(__dirname, '../../../apps/web/public/data', `${game}-craft-mods.json`);
  return (JSON.parse(readFileSync(file, 'utf8')) as { families: CatalogFamily[] }).families;
}

function rollMidpoint(template: string): string {
  return template.replace(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, (_, min: string, max: string) => {
    // Match the precision and rounding used in the workbench's 50% roll.
    const decimals = Math.max(min.split('.')[1]?.length ?? 0, max.split('.')[1]?.length ?? 0);
    const factor = 10 ** decimals;
    return String(Math.round((Number(min) + (Number(max) - Number(min)) / 2) * factor) / factor);
  });
}

const chineseLocales = ['zh-CN', 'zh-TW'] as const;
const hasChinese = /[\u3400-\u9fff]/;
const untranslatedText = /[a-z\[\]]|\{\d+\}/i;

function assertLocalized(localized: string, context: string) {
  expect(localized, context).toMatch(hasChinese);
  expect(localized, context).not.toMatch(untranslatedText);
}

describe('shipping crafting catalogs', () => {
  const poe1 = readCatalog('poe1');
  const poe2 = readCatalog('poe2');
  const infusion = poe2.find(family => family.id === 'abyss:suffix:ChanceToGainAdditionalInfusion')!;

  it.each(chineseLocales)('localizes the wrapped PoE 2 Abyss infusion in %s', locale => {
    const template = infusion.tiers[0]!.template;
    expect(template).toContain('gain an\nadditional');
    for (const [input, roll] of [[template, '(15-25)'], [rollMidpoint(template), '20']]) {
      const localized = localizeStatLine(input!, locale);
      assertLocalized(localized, input!);
      expect(localized).toContain(`${roll}%`);
      expect(localized).toBe(localizeStatLine(input!.replace('\n', ' '), locale));
      expect(localized).toBe(localizeStatLine(input!.replace('\n', '\r\n\t'), locale));
      expect(localized).toBe(localizeStatLine(input!.replace('\n', '   '), locale));
    }
  });

  it.each([
    ['Socketed Gems are Supported by Level 20 Concentrated Effect Support', '集中效应', '集中效應'],
    ['Socketed Attacks have -15 to Total Mana Cost', '-15', '-15'],
    ['Socketed Gems deal 30% more Elemental Damage', '元素伤害', '元素傷害'],
    ['Adds 1 to 3 Cold Damage to Attacks with this Weapon per 10 Dexterity', '每拥有 10 点敏捷', '每有 10 點敏捷'],
    ['25% chance to Shock Attackers for 4 seconds on Block', '25% 几率', '25% 機率'],
  ])('localizes and round-trips the PoE 1 Influence stat %s', (input, cn, tw) => {
    for (const [locale, wording] of [['zh-CN', cn], ['zh-TW', tw]] as const) {
      const localized = localizeStatLine(input, locale);
      assertLocalized(localized, locale);
      expect(localized).toContain(wording);
      expect(normalizeStatLineToEn(localized)).toBe(input);
    }
  });

  it.each(chineseLocales)('localizes 1.0 more-damage, Anaemia and corrected block rolls in %s', locale => {
    const examples = [
      ['AbyssModWandKurgalPrefixInvocatedMoreSpellDamage', '(45-55)%'],
      ['GenesisTreeAmuletAnaemiaOnHit', '(2-3)%'],
      ['AbyssModShieldUlamanSuffixLightningTakenAsPhysAndGlancingWhileActiveBlocking', '(8-15)%'],
    ];
    for (const [id, range] of examples) {
      const tier = poe2.flatMap(f => f.tiers).find(t => t.id === id)!;
      expect(tier, id).toBeDefined();
      expect(tier.template, id).not.toMatch(/\{[^}]*\}/);
      const localized = localizeStatLine(tier.template, locale);
      assertLocalized(localized, id!);
      expect(localized).toContain(range);
      if (id === 'AbyssModWandKurgalPrefixInvocatedMoreSpellDamage') expect(localized).toContain(locale === 'zh-CN' ? '总增' : '更多');
      if (id === 'GenesisTreeAmuletAnaemiaOnHit') expect(localized).toContain(locale === 'zh-CN' ? '额外生命流失' : '額外生命流失');
    }
  });

  it('covers every shipping pool present in PoE 1 and PoE 2 crafting catalogs', () => {
    expect(new Set(poe1.map(f => f.pool))).toEqual(new Set([
      'base', 'crafted', 'veiled', 'essence', 'delve', 'incursion',
      'influence', 'eldritch_exarch', 'eldritch_eater', 'synthesised', 'corrupted',
    ]));
    expect(new Set(poe2.map(f => f.pool))).toEqual(new Set([
      'base', 'abyss', 'breach', 'essence', 'alloy', 'bloodmarked', 'corrupted',
    ]));
  });

  it.each([
    ['While a Pinnacle Atlas Boss is in your Presence, +12% to Fire Resistance', '当巅峰异界首领在你周围时，', '當巔峰異界頭目在你周圍時，'],
    ['While a Unique Enemy is in your Presence, 15% increased Conductivity Curse Effect', '当传奇敌人在你周围时，', '當傳奇敵人在你周圍時，'],
    ['While a Pinnacle Atlas Boss is in your Presence, Unnerve Enemies for 4 seconds on Hit', '当巅峰异界首领在你周围时，击中时使敌人胆怯 4 秒', '當巔峰異界頭目在你周圍時，擊中時使敵人膽怯 4 秒'],
    ['1 Added Passive Skill is Adrenaline', '其中 1 个增加的天赋为 肾上腺素', '其中 1 個增加的天賦為 腎上腺素'],
    ['1 Added Passive Skill is Advance Guard', '先遣卫士', '先鋒部隊'],
    ['1 Added Passive Skill is Wrapped in Flame', '火焰缠身', '火焰包覆'],
    ['Added Small Passive Skills also grant: 3% increased Attack and Cast Speed with Elemental Skills', '新增小型天赋技能还提供：', '新增小型天賦技能還提供：'],
    ['Added Small Passive Skills also grant: 4% increased Warcry Duration', '新增小型天赋技能还提供：', '新增小型天賦技能還提供：'],
  ])('localizes and round-trips compositional PoE 1 crafting mod %s', (input, cn, tw) => {
    for (const [locale, wording] of [['zh-CN', cn], ['zh-TW', tw]] as const) {
      const localized = localizeStatLine(input, locale, 'poe1');
      assertLocalized(localized, `${locale}/${input}`);
      expect(localized).toContain(wording);
      expect(normalizeStatLineToEn(localized, 'poe1')).toBe(input);
    }
  });

  it.each(chineseLocales)('localizes PoE 2 base and bloodmarked 1.0.1 craft modifiers in %s', locale => {
    const cases: ReadonlyArray<readonly [string, string?]> = [
      ['(12-15)% increased Effect of Arcane Surge on you per ten percent missing Mana', '(12-15)%'],
      ['Spells which do not already consume Power Charges consume a Power Charge if able to deal (15-20)% more Damage', '(15-20)%'],
      ['Non-Channelling Spells cost an additional 2% of your maximum Mana\nNon-Channelling Spells Gain 1% of Damage as extra Fire damage for each 100 current Mana you have', '100'],
      ['Skills detonated by Detonators deal 10% more Damage', '10%'],
      ['Enemy Critical Hit Chance against you is Unlucky', undefined],
      ['50% of Elemental Damage is taken from Mana before Life', '50%'],
      ["(10-12)% of Damage from Hits is taken from your nearest Shade's Life before you", '(10-12)%'],
      ['(16-24)% increased Stun Threshold while Parrying', '(16-24)%'],
      ['Skills which can be boosted by Elemental Ground Surfaces can\nalso be Boosted by Blood Ground', undefined],
    ];
    for (const [input, token] of cases) {
      for (const gameArg of [undefined, 'poe2'] as const) {
        const localized = localizeStatLine(input, locale, gameArg);
        assertLocalized(localized, `${locale}/${gameArg ?? 'auto'}/${input}`);
        if (token) expect(localized).toContain(token);
      }
    }
  });

  it.each([
    { game: 'PoE 1', gameId: 'poe1' as const, pool: 'base', catalog: poe1 },
    { game: 'PoE 1', gameId: 'poe1' as const, pool: 'crafted', catalog: poe1 },
    { game: 'PoE 1', gameId: 'poe1' as const, pool: 'veiled', catalog: poe1 },
    { game: 'PoE 1', gameId: 'poe1' as const, pool: 'essence', catalog: poe1 },
    { game: 'PoE 1', gameId: 'poe1' as const, pool: 'delve', catalog: poe1 },
    { game: 'PoE 1', gameId: 'poe1' as const, pool: 'incursion', catalog: poe1 },
    { game: 'PoE 1', gameId: 'poe1' as const, pool: 'influence', catalog: poe1 },
    { game: 'PoE 1', gameId: 'poe1' as const, pool: 'eldritch_exarch', catalog: poe1 },
    { game: 'PoE 1', gameId: 'poe1' as const, pool: 'eldritch_eater', catalog: poe1 },
    { game: 'PoE 1', gameId: 'poe1' as const, pool: 'synthesised', catalog: poe1 },
    { game: 'PoE 1', gameId: 'poe1' as const, pool: 'corrupted', catalog: poe1 },
    { game: 'PoE 2', gameId: 'poe2' as const, pool: 'base', catalog: poe2 },
    { game: 'PoE 2', gameId: 'poe2' as const, pool: 'abyss', catalog: poe2 },
    { game: 'PoE 2', gameId: 'poe2' as const, pool: 'breach', catalog: poe2 },
    { game: 'PoE 2', gameId: 'poe2' as const, pool: 'essence', catalog: poe2 },
    { game: 'PoE 2', gameId: 'poe2' as const, pool: 'alloy', catalog: poe2 },
    { game: 'PoE 2', gameId: 'poe2' as const, pool: 'bloodmarked', catalog: poe2 },
    { game: 'PoE 2', gameId: 'poe2' as const, pool: 'corrupted', catalog: poe2 },
  ])('localizes every $game $pool family and tier', ({ catalog, gameId, pool }) => {
    const families = catalog.filter(family => family.pool === pool);
    expect(families.length).toBeGreaterThan(0);
    for (const family of families) {
      for (const { id, template } of family.tiers) {
        for (const input of new Set([template, rollMidpoint(template)])) {
          for (const locale of chineseLocales) {
            for (const scoped of [undefined, gameId] as const) {
              const context = `${family.id}/${id}/${locale}/${scoped ?? 'auto'}/${input}`;
              const localized = localizeStatLine(input, locale, scoped);
              assertLocalized(localized, context);
              for (const range of input.match(/\([+-]?[\d.]+-[+-]?[\d.]+\)/g) ?? []) {
                expect(localized, context).toContain(range);
              }
              // Independent stats can be localized individually. A wrapped sentence
              // takes the complete-description path and produces one line.
              if (localized.includes('\n')) {
                expect(localized, context).toBe(
                  input.split('\n').map(line => localizeStatLine(line, locale, scoped)).join('\n'),
                );
              }
            }
          }
        }
      }
    }
  });
});

// Upstream equipment descriptions, including inactive/legacy tiers. Keep these
// self-contained so the regression suite never depends on an upstream checkout.
// Fractional statOrder continuations are joined into their complete description.
const craftingPools: Record<string, readonly string[]> = {
  "Base + Essence": [
    "(100-109)% increased Critical Hit Chance with Traps",
    "+(35-39)% to Critical Damage Bonus with Traps",
    "+2 Charm Slots",
    "Grenade Skills have +1 Cooldown Use",
    "Grenade Skills have +2 Cooldown Uses",
    "Bears the Mark of the Abyssal Lord",
    "+(11-12)% chance to Block Projectile Attack Damage",
    "(20-40)% increased Fishing Line Strength",
    "(15-30)% reduced Fishing Pool Consumption",
    "Rhoa Feather Lure",
    "Karui Stone Hook",
    "(30-50)% increased Fishing Range",
    "(15-20)% increased Quantity of Fish Caught",
    "(25-40)% increased Rarity of Fish Caught",
    "Leech Life 150% faster",
    "Socketed Gems deal 175 to 225 Added Fire Damage",
    "Socketed Gems have +3.5% Critical Hit Chance",
    "4 to 7 Added Cold Damage per Frenzy Charge",
    "8 to 12 Added Cold Damage per Frenzy Charge",
    "You and your Minions take 40% reduced Reflected Damage",
    "25% chance to gain a Power Charge when you Block",
    "Chill Nearby Enemies when you Block",
    "10% chance to Recover 10% of maximum Mana when you use a Skill",
    "(15-25)% chance to Crush on Hit",
    "16% chance to gain a Power, Frenzy, or Endurance Charge on kill",
    "Socketed Non-Curse Aura Gems have 20% increased Aura Effect",
    "Cast Level 20 Fire Burst on Hit",
    "Triggers Level 20 Spectral Spirits when Equipped +3 to maximum number of Spectral Spirits",
    "Gain Onslaught for 3 seconds when Hit",
    "You gain Onslaught for 6 seconds when Hit",
    "Your Hits inflict Decay, dealing 700 Chaos Damage per second for 8 seconds",
    "12% increased Movement speed while on Burning, Chilled or Shocked ground",
    "70% increased Mana Regeneration Rate while Shocked",
    "Recover 5% of your maximum Mana when you Block",
    "(26-30)% of Fire Damage taken Recouped as Life",
    "(26-30)% of Cold Damage taken Recouped as Life",
    "(26-30)% of Lightning Damage taken Recouped as Life",
    "Inflict Anaemia on Hit Anaemia allows +(2-3) Corrupted Blood debuffs to be inflicted on enemies",
    "+(4-5)% to Fire Spell Critical Hit Chance",
    "Sealed Skills have +1 to maximum Seals",
    "+1 to maximum number of Elemental Infusions",
    "Sealed Skills have (21-35)% increased Seal gain frequency",
    "Offering Skills have (16-23)% increased Buff effect",
    "Minions Break Armour equal to (2-4)% of Physical damage dealt",
    "Minions have (40-49)% increased Magnitude of Damaging Ailments",
    "Minions have (20-30)% increased Skill Speed with Command Skills",
    "Gain (8-12)% of Damage as Extra Lightning Damage with Spells",
    "Gain (8-12)% of Damage as Extra Fire Damage with Spells",
    "Gain (8-12)% of Damage as Extra Cold Damage with Spells",
    "Invocated skills have (25-35)% increased Maximum Energy",
    "(20-30)% increased Magnitude of Impales inflicted with Spells",
    "(41-59)% increased Fire Damage if you've collected a Fire Infusion in the last 8 seconds",
    "(41-59)% increased Lightning Damage if you've collected a Lightning Infusion in the last 8 seconds",
    "(41-59)% increased Cold Damage if you've collected a Cold Infusion in the last 8 seconds",
    "Skills have (40-50)% chance to not remove Elemental Infusions but still count as consuming them if you've lost an Archon Buff in the past 6 seconds",
    "(30-40)% increased Magnitude of Elemental Ailments you inflict with Spells",
    "(35-42)% increased Archon Buff duration",
    "(35-50)% to gain Archon of Undeath when you create an Offering",
    "(7-12)% increased Minion Damage per different Command Skill used in the past 15 seconds",
    "Your Minions are Gigantic if they have Revived Recently",
    "(15-20)% increased Runic Ward Regeneration Rate",
    "Gain (42-52)% of Damage as Extra Fire Damage while you are missing Runic Ward",
    "(10-15)% increased Attack Speed while missing Runic Ward",
    "Recover (32-45) Runic Ward when a Charm is used",
    "(25-35)% chance to Chain an additional time",
    "(25-50)% chance to gain Nature's Archon when your Plants Overgrow",
    "+1 to Limit for Elemental Skills",
    "(60-75)% chance for Skills to retain 40% of Glory on use",
    "Tempest Bells are destroyed after an additional (4-5) Hits",
    "+2 to maximum number of Summoned Ballista Totems",
    "Lightning Damage from Hits also Contributes to Flammability and Ignite Magnitudes",
    "(26-27)% more Attack damage while on Low Mana",
    "Gain (16-24) Life per Enemy Hit with Attacks if you have dealt a Critical Hit Recently",
    "Prevent +3% of Damage from Deflected Hits",
    "Prevent +4% of Damage from Deflected Hits",
    "Prevent +5% of Damage from Deflected Hits",
    "Prevent +6% of Damage from Deflected Hits",
    "Prevent +7% of Damage from Deflected Hits",
    "(7-9)% increased Strength and Dexterity",
    "(7-9)% increased Strength and Intelligence",
    "(7-9)% increased Dexterity and Intelligence",
    "Chance to Poison is calculated from your base chance to inflict Bleeding instead",
    "Chance to inflict Bleeding is calculated from your base chance to Poison instead",
    "Attack Hits Aggravate any Bleeding on targets which is older than (3-4) seconds",
    "Gain (11-15)% of Physical Damage as Extra Cold Damage against Dazed Enemies",
    "Life Leech can Overflow Maximum Life",
    "(17-23)% increased Attack Speed when on Full Life",
    "Burning Enemies you kill have a (31-50)% chance to Explode, dealing a tenth of their maximum Life as Fire Damage",
    "+(26-40) to Ailment Threshold",
    "Enemies take (11-15)% increased Damage for each Elemental Ailment type among your Ailments on them",
    "(15-35)% increased Evasion while Leeching",
    "Damage with Weapons Penetrates (10-17)% Chaos Resistance",
    "Gain (1-10) Life per Cursed Enemy Hit with Attacks",
    "Gain (1-10) Mana per Cursed Enemy Hit with Attacks",
    "Melee Attacks fire an additional Projectile",
    "Melee Attacks fire 2 additional Projectiles",
    "Melee Attacks fire 3 additional Projectiles",
    "Projectiles have (26-30)% chance to Shock",
    "Attacks Chain an additional time",
    "Attacks Chain 2 additional times",
    "Projectiles have (65-85)% chance to Fork if you've dealt a Melee Hit in the past eight seconds",
    "When your Marks are Consumed, they have (20-29)% chance to Mark another Enemy within 3 metres",
    "(20-29)% increased Damage with Hits against Marked Enemy",
    "Projectiles have (45-65)% chance to Fork",
    "(15-16)% chance for Remnants you pick up to count as picking up an additional Remnant",
    "(10-30)% chance to gain a Power Charge when you Stun",
    "(12-23)% of Damage taken from Deflected Hits Recouped as Life",
    "Charms gain (0.13-0.27) charges per Second",
    "Life Flasks gain (0.13-0.27) charges per Second",
    "Recover (2-6)% of your maximum Mana when an Enemy dies in your Presence",
    "Non-Channelling Skills Cost -(8-3) Mana",
    "Dazes on Hit",
    "Attacks have added Chaos damage equal to (1-3)% of maximum Life",
    "(20-35)% increased Damage for each Poison on you up to a maximum of 75%",
    "(17-25)% increased Movement Speed for each Poison on you up to a maximum of 50%",
    "Regenerate (5-15)% of maximum Life per second while Frozen",
    "(10-20)% increased Damage with Hits per Curse on Enemy",
    "Gain 1% of Physical Damage as Extra Fire Damage per Rage",
    "Spells have (21-25)% increased Cooldown Recovery Rate",
    "Gain (42-52)% of Damage as Extra Cold Damage while you are missing Runic Ward",
    "Gain (42-52)% of Damage as Extra Lightning Damage while you are missing Runic Ward",
    "Gain (42-52)% of Damage as Extra Chaos Damage while you are missing Runic Ward",
    "(5-50)% reduced Duration of Ailments on You",
    "(35-60)% increased Rage Cost Efficiency",
    "Inherent Rage loss starts 1 second later",
    "Inherent Rage loss starts (3-5) seconds later",
    "(40-60)% chance to build an additional Combo on Hit",
    "(15-20)% increased Explicit Fire Modifier magnitudes",
    "(15-20)% increased Explicit Lightning Modifier magnitudes",
    "(15-20)% increased Explicit Cold Modifier magnitudes",
    "(25-30)% increased Explicit Mana Modifier magnitudes",
    "(20-30)% increased Explicit Critical Modifier magnitudes",
    "Leech Life (15-25)% faster",
    "+(3-4) to Level of all Mark Skills",
    "+(20-30)% to Fire Resistance",
    "Gain (10-20)% of Physical Damage as Extra Cold Damage",
    "Gain 15% of Physical Damage as Extra Cold Damage",
    "+(10-20) to Spirit",
    "(10-20)% increased Deflection Rating",
    "(15-25)% increased Critical Damage Bonus",
    "(10-15)% increased Life Cost Efficiency",
    "(15-25)% increased Exposure Effect",
    "(20-30)% increased Stun Buildup",
    "(20-30)% increased Ailment Threshold",
    "(10-20)% increased Damage with Quarterstaves",
    "(10-20)% increased Damage with Spears",
  ],
  "Abyss": [
    "(20-30)% increased chance to Poison",
    "(15-25)% chance for Attack Hits to apply Incision",
    "(8-12)% increased Skill Speed if you've consumed a Frenzy Charge Recently",
    "Life Flasks gain (0.1-0.2) charges per Second",
    "(10-15)% chance for Flasks you use to not consume Charges",
    "(20-30)% increased Life Regeneration rate during Effect of any Life Flask",
    "(17-25)% reduced Slowing Potency of Debuffs on You if you've used a Charm Recently",
    "Charms gain (0.1-0.2) charges per Second",
    "2 to 4 Fire Thorns damage per 100 maximum Life",
    "+(2-4)% to Thorns Critical Hit Chance",
    "Hits have (17-25)% reduced Critical Hit Chance against you",
    "Prevent +(3-5)% of Damage from Deflected Hits",
    "(30-40)% of Physical Damage taken as Lightning while your Shield is raised",
    "You take (8-15)% of damage from Blocked Hits with a raised Shield",
    "Shield Skills fully Break Armour when they Heavy Stun targets",
    "Your Heavy Stun buildup empties (30-40)% faster",
    "(61-79)% increased Spell Damage while wielding a Melee Weapon",
    "(15-25)% of Spell Mana Cost Converted to Life Cost",
    "Offering Skills have (12-20)% increased Buff effect",
    "Invocated Spells deal (75-89)% increased Damage",
    "(15-25)% chance when collecting an Elemental Infusion to gain an additional Elemental Infusion of the same type",
    "Increases and Reductions to Projectile Speed also apply to Damage with Bows",
    "Projectile Attacks have a (10-18)% chance to fire two additional Projectiles while moving",
    "Projectiles deal (85-109)% increased Damage with Hits against Enemies within 2m",
    "Projectiles have (27-38)% increased Critical Damage Bonus against Enemies within 2m",
    "Projectiles deal (60-79)% increased Damage with Hits against Enemies further than 6m",
    "Projectiles have (25-34)% increased Critical Hit Chance against Enemies further than 6m",
    "(20-30)% increased Magnitude of Shock if you've consumed a Frenzy Charge Recently",
    "(20-30)% increased Magnitude of Ignite if you've consumed an Endurance Charge Recently",
    "(20-30)% increased Freeze Buildup if you've consumed an Power Charge Recently",
    "(20-30)% chance for Skills to retain 40% of Glory on use",
    "Equipment and Skill Gems have (10-15)% reduced Attribute Requirements",
    "Invocated Spells have (10-20)% chance to consume half as much Energy",
    "(4-5)% increased Spell Damage per 100 Maximum Life",
    "(25-35)% increased Archon Buff duration",
    "+(1-2) to maximum number of Elemental Infusions",
    "(26-36)% increased Cast Speed while on Full Mana",
    "Enemies Hindered by you take (4-7)% increased Physical Damage",
    "Enemies Hindered by you take (4-7)% increased Elemental Damage",
    "Enemies Hindered by you take (4-7)% increased Chaos Damage",
    "Attacks with this Weapon Penetrate (15-25)% Lightning Resistance",
    "Attacks with this Weapon Penetrate (15-25)% Fire Resistance",
    "Attacks with this Weapon Penetrate (15-25)% Cold Resistance",
    "(8-15)% increased Cost Efficiency of Attacks",
    "Melee Attack Skills have +1 to maximum number of Summoned Totems",
    "(86-99)% increased Damage while you have a Totem",
    "Skills which create Fissures have a (25-31)% chance to create an additional Fissure",
    "(16-23)% chance for Mace Slam Skills you use yourself to cause an additional Aftershock",
    "Recover (6-12)% of Maximum Life when you expend at least 10 Combo",
    "(25-40)% chance to build an additional Combo on Hit",
    "Recover (4-6)% of Maximum Mana when you expend at least 10 Combo",
    "+1 to maximum number of Summoned Ballista Totems",
    "Attacks Chain an additional time",
    "Grenade Skills have +1 Cooldown Use",
    "(101-121)% increased Grenade Damage",
    "(20-30)% increased Grenade Duration",
    "Grenades have (15-25)% chance to activate a second time",
    "(17-25)% increased Reload Speed",
    "(40-50)% increased Life Regeneration Rate while moving",
  ],
  "Breach": [
    "Inflict Anaemia on Hit Anaemia allows +(2-3) Corrupted Blood debuffs to be inflicted on enemies",
    "+(4-5)% to Fire Spell Critical Hit Chance",
    "Sealed Skills have +1 to maximum Seals",
    "+1 to maximum number of Elemental Infusions",
    "Sealed Skills have (21-35)% increased Seal gain frequency",
    "Offering Skills have (23-30)% increased Buff effect",
    "Minions Break Armour equal to (2-4)% of Physical damage dealt",
    "Minions have (35-45)% increased Magnitude of Damaging Ailments",
    "Minions have (20-30)% increased Skill Speed with Command Skills",
    "(40-50)% Surpassing Chance to gain a Puppet Master stack whenever you use a Command Skill",
    "Gain (8-12)% of Damage as Extra Lightning Damage with Spells",
    "Gain (8-12)% of Damage as Extra Fire Damage with Spells",
    "Gain (8-12)% of Damage as Extra Cold Damage with Spells",
    "Invocated skills have (25-35)% increased Maximum Energy",
    "(20-30)% increased Magnitude of Impales inflicted with Spells",
    "(41-59)% increased Fire Damage if you've collected a Fire Infusion in the last 8 seconds",
    "(41-59)% increased Lightning Damage if you've collected a Lightning Infusion in the last 8 seconds",
    "(41-59)% increased Cold Damage if you've collected a Cold Infusion in the last 8 seconds",
    "Skills have (40-50)% chance to not remove Elemental Infusions but still count as consuming them if you've lost an Archon Buff in the past 6 seconds",
    "(30-40)% increased Magnitude of Elemental Ailments you inflict with Spells",
    "(40-50)% increased Archon Buff duration",
    "(35-50)% to gain Archon of Undeath when you create an Offering",
    "(7-12)% increased Minion Damage per different Command Skill used in the past 15 seconds",
    "Your Minions are Gigantic if they have Revived Recently",
    "Gain (10-20)% of Physical Damage as Extra Cold Damage",
    "Minions have +(50-100)% Surpassing chance to fire an additional Projectile",
    "Temporary Minion Skills have +1 to Limit of Minions summoned",
    "(25-35)% increased Exposure Effect",
    "(20-39)% increased effect of Archon Buffs on you",
    "5% of Damage from Hits is taken from your Spectres' Life before you",
    "(7-10)% increased Reservation Efficiency of Minion Skills",
    "Minions' Strikes have Melee Splash",
    "(35-49)% increased Minion Duration",
  ],
  "Corrupted": [
    "(20-30)% increased Weapon Swap Speed",
    "Life Flasks gain (0.08-0.17) charges per Second",
    "Charms gain (0.08-0.17) charges per Second",
    "(10-15)% chance to Poison on Hit with this weapon",
  ],
  "PoE 1 Base / Crafted / Influence / Corrupted": [
    "+(60-79) to maximum Life",
    "(80-100)% increased Armour and Evasion",
    "Adds (10-15) to (20-30) Physical Damage",
    "Can have up to 3 Crafted Modifiers",
    "Prefix Modifiers cannot be changed",
    "Suffix Modifiers cannot be changed",
    "Cannot roll Attack Modifiers",
    "Cannot roll Caster Modifiers",
    "(21-25)% reduced Effect of Chill and Shock on you",
    "+(10-15)% Chaos Resistance against Damage Over Time",
    "Shock Enemies within 3 metres for 4 Seconds when you Focus",
    "You are Immune to Ailments while Focused",
    "You have Vaal Pact while Focused",
    "Minions Recover 100% of their Life when you Focus",
    "1% of Evasion Rating is Regenerated as Life per second while Focused",
    "Banner Skills have (10-20)% increased Aura Effect",
    "+(20-30)% Critical Strike Multiplier while a Rare or Unique Enemy is within 6 metres",
    "Regenerate 150 Energy Shield per second while a Rare or Unique Enemy is within 6 metres",
    "Trigger Level 10 Summon Spectral Wolf on Kill",
    "(5-10)% chance to Avoid Damage of each Element from Hits during Soul Gain Prevention",
    "+(100-150) to Armour during Soul Gain Prevention",
    "You have Onslaught during Soul Gain Prevention",
    "+(1-2) to Level of Socketed Vaal Gems",
    "+2 to Level of Socketed Trap or Mine Gems",
    "+2 to Level of Socketed Warcry Gems",
    "+1 to Maximum Frenzy Charges",
    "Curse Enemies with Vulnerability on Hit",
    "Curse Enemies with Conductivity on Hit",
    "Curse Enemies with Punishment on Hit",
    "Gain (5-10)% of Physical Damage as Extra Chaos Damage",
    "Socketed Gems are Supported by Level 12 Cast On Critical Strike Support",
    "Socketed Gems are Supported by Level 10 Increased Area of Effect Support",
    "Socketed Gems are Supported by Level 10 Lifetap Support",
    "Grants Level 23 Purity of Fire",
    "Grants Level 23 Despair",
    "Projectiles deal (20-30)% increased Damage with Hits and Ailments for each time they have Chained",
    "Unaffected by Desecrated Ground",
    "(4-6)% reduced Damage taken from Projectile Hits",
    "Gain a Frenzy Charge after Spending a total of 200 Mana",
    "Versatile Combatant",
  ],
};

describe('equipment crafting descriptions across PoE 1 and PoE 2', () => {
  it('restores singular and plural crafting counts after a Chinese clipboard round trip', () => {
    for (const line of [
      'Grenade Skills have +1 Cooldown Use', 'Grenade Skills have +2 Cooldown Uses',
      'Inherent Rage Loss starts 1 second later', 'Inherent Rage Loss starts 10 seconds later',
    ]) {
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        expect(normalizeStatLineToEn(localizeStatLine(line, locale))).toBe(line);
      }
    }
  });

  it('resolves PoE 2 inline links for all three preview languages', () => {
    const marked = 'Gain (10-20)% of [PhysicalDamage|Physical Damage] as Extra [ColdDamage|Cold Damage]';
    const plain = 'Gain (10-20)% of Physical Damage as Extra Cold Damage';
    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      expect(localizeStatLine(marked, locale)).toBe(localizeStatLine(plain, locale));
      expect(localizeStatLine(marked, locale)).not.toMatch(/\[[^\]]*\||[\[\]]/);
    }
  });

  it('localizes complete descriptions wrapped across Lua stat lines', () => {
    for (const line of [
      'Inflict Anaemia on Hit\nAnaemia allows +(2-3) Corrupted Blood debuffs to be inflicted on enemies',
      '(15-25)% chance when collecting an Elemental Infusion to gain an\nadditional Elemental Infusion of the same type',
      'Burning Enemies you kill have a (31-50)% chance to Explode, dealing a\ntenth of their maximum Life as Fire Damage',
    ]) {
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        expect(localizeStatLine(line, locale)).toMatch(/[\u3400-\u9fff]/);
        expect(localizeStatLine(line, locale)).not.toMatch(/[a-z]{3,}|\[[^\]]*\|/i);
      }
      expect(localizeStatLine(line, 'en')).toBe(line);
    }
  });

  it('keeps different rolls and fixed thresholds attached to their mechanics', () => {
    for (const [en, cn] of [
      ['23% chance for Skills to retain 40% of Glory on use', '技能使用时有 23% 几率保留 40% 荣耀'],
      ['2 to 4 Fire Thorns damage per 100 maximum Life', '提供 2 至 4 点火焰荆棘伤害，每 100 点最大生命生效一次'],
      ['Projectiles deal 27% increased Damage with Hits against Enemies within 2m', '投射物对 2 米内的敌人造成的击中伤害提高 27%'],
      ['Recover 15% of Maximum Life when you expend at least 10 Combo', '回复最大生命的 15%，条件为消耗至少 10 点连击'],
      ["Skills have 45% chance to not remove Elemental Infusions but still count as consuming them if you've lost an Archon Buff in the past 6 seconds", '技能有 45% 几率不移除元素灌注但仍视为消耗，条件为你在过去 6 秒内失去过执政官增益'],
    ] as const) {
      expect(localizeStatLine(en, 'zh-CN')).toBe(cn);
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        expect(normalizeStatLineToEn(localizeStatLine(en, locale))).toBe(en);
      }
    }
  });

  it('preserves signed and decimal ranges without changing clipboard interpolation', () => {
    for (const line of [
      'Gain (10-20)% of Damage as Extra Cold Damage with Spells',
      'Non-Channelling Skills Cost -(5-10) Mana',
      'Charms gain (0.1-0.3) charges per Second',
      '(-20--10)% increased Reload Speed',
    ]) {
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const localized = localizeStatLine(line, locale);
        expect(localized).toMatch(/[\u3400-\u9fff]/);
        expect(localized).not.toMatch(/[a-z]{3,}/i);
        expect(localized).toContain(line.match(/\([^)]*\)/)![0]);
      }
    }
    expect(normalizeStatLineToEn('装填速度提高 (10-20)%')).toBe('15% increased Reload Speed');
  });

  it('distinguishes Eternal Suffering and Misery Everlasting cluster notables across zh-CN and zh-TW round-trips', () => {
    for (const [en, cn, tw] of [
      ['1 Added Passive Skill is Eternal Suffering', '其中 1 个增加的天赋为 永恒苦难', '其中 1 個增加的天賦為 永恆磨難'],
      ['1 Added Passive Skill is Misery Everlasting', '其中 1 个增加的天赋为 苦痛永存', '其中 1 個增加的天賦為 永恆苦難'],
    ] as const) {
      expect(localizeStatLine(en, 'zh-CN', 'poe1')).toBe(cn);
      expect(localizeStatLine(en, 'zh-TW', 'poe1')).toBe(tw);
      expect(normalizeStatLineToEn(cn, 'poe1')).toBe(en);
      expect(normalizeStatLineToEn(tw, 'poe1')).toBe(en);
    }
  });

  it('Round 3: round-trips GenesisTreeBeltDamageRemovedFromSpectres cleanly in PoE 2 without regressing PoE 1', () => {
    const poe2En = "5% of Damage from Hits is taken from your Spectres' Life before you";
    const cn = localizeStatLine(poe2En, 'zh-CN', 'poe2');
    const tw = localizeStatLine(poe2En, 'zh-TW', 'poe2');
    expect(cn).toBe('有 5% 被击中的伤害优先由你的灵体承受');
    expect(tw).toBe('有 5% 被擊中的傷害優先由你的靈體承受');
    expect(normalizeStatLineToPoe2En(cn, { target: 'import', item: true })).toBe(poe2En);
    expect(normalizeStatLineToPoe2En(tw, { target: 'import', item: true })).toBe(poe2En);
    expect(normalizeStatLineToPoe2En('被擊中時，生命值所受的5%傷害由你的幽魂扣除', { target: 'import', item: true })).toBe(poe2En);
    expect(normalizeStatLineToEn(cn, 'poe1')).toBe(
      "5% of Damage from Hits is taken from your Raised Spectres' Life before you",
    );
  });

  it('Round 3: round-trips FlaskExtraLifeCostsMana Life Recovered in PoE 2 without colliding with Life Recovery rate or Flasks', () => {
    expect(normalizeStatLineToPoe2En('生命回复提高 97%', { target: 'import', item: true })).toBe('97% increased Life Recovered');
    expect(normalizeStatLineToPoe2En('增加 97% 生命回復', { target: 'import', item: true })).toBe('97% increased Life Recovered');
    expect(normalizeStatLineToPoe2En('增加97%生命恢復', { target: 'import', item: true })).toBe('97% increased Life Recovered');
    expect(normalizeStatLineToPoe2En('生命回复降低 25%', { target: 'import', item: true })).toBe('25% reduced Life Recovered');
    expect(normalizeStatLineToPoe2En('生命回复总增 40%', { target: 'import', item: true })).toBe('40% more Life Recovered');
    expect(normalizeStatLineToPoe2En('生命回复总降 30%', { target: 'import', item: true })).toBe('30% less Life Recovered');
    // Distinct Life Recovery rate / Flask recovery lines must never collide
    expect(normalizeStatLineToPoe2En('生命回复率提高 20%', { target: 'import', item: true })).toBe('20% increased Life Recovery rate');
    expect(normalizeStatLineToPoe2En('药剂的生命回复提高 20%', { target: 'import', item: true })).toBe('20% increased Life Recovery from Flasks');
    expect(normalizeStatLineToPoe2En('药剂生命回复速度提高 20%', { target: 'import', item: true })).toBe('20% increased Flask Life Recovery rate');
  });

  it('Round 3: unifies all 7 DestructionInfluence Explicit Modifier magnitude templates while keeping legacy CN/TW import aliases', () => {
    const destructionCases: ReadonlyArray<readonly [string, string, string, string, string, string]> = [
      ['(10-15)% increased Explicit Physical Modifier magnitudes', '外延物理词缀增幅提高 (10-15)%', '增加 (10-15)% 外延物理詞綴增幅', '物理显式词缀幅度提高 13%', '增加13%變動物理詞綴的大小', '13% increased Explicit Physical Modifier magnitudes'],
      ['(15-20)% increased Explicit Fire Modifier magnitudes', '外延火焰词缀增幅提高 (15-20)%', '增加 (15-20)% 外延火焰詞綴增幅', '火焰显式词缀幅度提高 18%', '增加18%變動火焰詞綴的大小', '18% increased Explicit Fire Modifier magnitudes'],
      ['(15-20)% increased Explicit Cold Modifier magnitudes', '外延冰霜词缀增幅提高 (15-20)%', '增加 (15-20)% 外延冰冷詞綴增幅', '冰霜显式词缀幅度提高 18%', '增加18%變動冰冷詞綴的大小', '18% increased Explicit Cold Modifier magnitudes'],
      ['(15-20)% increased Explicit Lightning Modifier magnitudes', '外延闪电词缀增幅提高 (15-20)%', '增加 (15-20)% 外延閃電詞綴增幅', '闪电显式词缀幅度提高 18%', '增加18%變動閃電詞綴的大小', '18% increased Explicit Lightning Modifier magnitudes'],
      ['(15-20)% increased Explicit Elemental Damage Modifier magnitudes', '外延元素伤害词缀增幅提高 (15-20)%', '增加 (15-20)% 外延元素傷害詞綴增幅', '元素伤害显式词缀幅度提高 18%', '增加18%變動元素傷害詞綴的大小', '18% increased Explicit Elemental Damage Modifier magnitudes'],
      ['(15-20)% increased Explicit Chaos Modifier magnitudes', '外延混沌词缀增幅提高 (15-20)%', '增加 (15-20)% 外延混沌詞綴增幅', '混沌显式词缀幅度提高 18%', '增加18%變動混沌詞綴的大小', '18% increased Explicit Chaos Modifier magnitudes'],
      ['(25-30)% increased Explicit Mana Modifier magnitudes', '外延魔力词缀增幅提高 (25-30)%', '增加 (25-30)% 外延魔力詞綴增幅', '魔力显式词缀幅度提高 28%', '增加28%變動魔力詞綴的大小', '28% increased Explicit Mana Modifier magnitudes'],
    ];
    for (const [template, expectedCn, expectedTw, legacyCn, officialTw, concreteEn] of destructionCases) {
      for (const scoped of ['poe2', undefined] as const) {
        expect(localizeStatLine(template, 'zh-CN', scoped), template).toBe(expectedCn);
        expect(localizeStatLine(template, 'zh-TW', scoped), template).toBe(expectedTw);
      }
      const concreteCn = localizeStatLine(concreteEn, 'zh-CN', 'poe2');
      const concreteTw = localizeStatLine(concreteEn, 'zh-TW', 'poe2');
      expect(normalizeStatLineToPoe2En(concreteCn, { target: 'import', item: true })).toBe(concreteEn);
      expect(normalizeStatLineToPoe2En(concreteTw, { target: 'import', item: true })).toBe(concreteEn);
      expect(normalizeStatLineToPoe2En(legacyCn, { target: 'import', item: true })).toBe(concreteEn);
      expect(normalizeStatLineToPoe2En(officialTw, { target: 'import', item: true })).toBe(concreteEn);
    }
  });

  it('Round 3: fixes sweep-discovered PoE 2 rune/craft and PoE 1 craft calc round-trip bugs', () => {
    // PoE 2 runes & item mods
    for (const en of [
      '+1 to Level of all Nova Skill Gems',
      '25% reduced Spirit',
      '15% less Spirit',
      'Gain 5% of maximum Life as Extra maximum Runic Ward',
      'Break 63% increased Armour',
      'Allies in your Presence deal 2 to 4 added Attack Physical Damage',
      '18% increased Damage for each type of Elemental Ailment on Enemy',
    ]) {
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const loc = localizeStatLine(en, locale, 'poe2');
        assertLocalized(loc, `${locale}/${en}`);
        expect(normalizeStatLineToPoe2En(loc, { target: 'import', item: true }), `${locale}/${en}`).toBe(en);
      }
    }
    // PoE 1 craft mods: Cruelty vs Brutality, Multiple Projectiles Support, TW Mana Recovery rate vs Mana Regeneration Rate
    for (const en of [
      'Socketed Gems are Supported by Level 10 Cruelty Support',
      'Socketed Gems are Supported by Level 20 Brutality Support',
      'Socketed Gems are Supported by Level 20 Multiple Projectiles Support',
      '10% increased Mana Recovery rate',
      '15% increased Mana Regeneration Rate',
    ]) {
      for (const locale of ['zh-CN', 'zh-TW'] as const) {
        const loc = localizeStatLine(en, locale, 'poe1');
        assertLocalized(loc, `${locale}/${en}`);
        expect(normalizeStatLineToEn(loc, 'poe1'), `${locale}/${en}`).toBe(en);
      }
    }
  });

  it('Round 3: exhaustive sweep verifies 0 English/markup leaks across all 4,062 poe2-item-mods.json mods (including 231 cultivated) and poe2-runes.json', () => {
    const dataDir = path.resolve(__dirname, '../../../apps/web/public/data');
    const itemMods = JSON.parse(readFileSync(path.join(dataDir, 'poe2-item-mods.json'), 'utf8')) as {
      mods: Array<{ id: string; p: string; s: string[] }>;
    };
    expect(itemMods.mods.length).toBeGreaterThanOrEqual(4062);
    expect(itemMods.mods.filter((m) => m.p === 'cultivated')).toHaveLength(231);

    const leaks: string[] = [];
    for (const mod of itemMods.mods) {
      const joined = mod.s.join('\n');
      for (const locale of chineseLocales) {
        const locJoined = localizeStatLine(joined, locale, 'poe2');
        if (!hasChinese.test(locJoined) || untranslatedText.test(locJoined)) {
          leaks.push(`item-mod-joined:${mod.p}:${mod.id}:${locale}:${joined} => ${locJoined}`);
        }
        for (const raw of mod.s) {
          const loc = localizeStatLine(raw, locale, 'poe2');
          if (!hasChinese.test(loc) || untranslatedText.test(loc)) {
            leaks.push(`item-mod:${mod.p}:${mod.id}:${locale}:${raw} => ${loc}`);
          }
        }
      }
    }

    const runesData = JSON.parse(readFileSync(path.join(dataDir, 'poe2-runes.json'), 'utf8')) as {
      runes: Record<string, Record<string, { lines?: string[]; bonded?: string[] }>>;
    };
    for (const [runeName, slots] of Object.entries(runesData.runes)) {
      for (const [slotName, info] of Object.entries(slots)) {
        const lines = [
          ...(info.lines ?? []),
          ...(info.bonded ?? []).map((b) => (b.startsWith('Bonded:') ? b : `Bonded: ${b}`)),
        ];
        for (const raw of lines) {
          for (const locale of chineseLocales) {
            const loc = localizeStatLine(raw, locale, 'poe2');
            if (!hasChinese.test(loc) || untranslatedText.test(loc)) {
              leaks.push(`rune:${runeName}/${slotName}:${locale}:${raw} => ${loc}`);
            }
          }
        }
      }
    }

    expect(leaks).toEqual([]);
  });

  for (const [pool, lines] of Object.entries(craftingPools)) {
    describe(pool, () => {
      it.each(lines)('%s', line => {
        // Exercise both tier-picker ranges and the concrete values on an item.
        const concrete = line.replace(/\(([+-]?[\d.]+)-([+-]?[\d.]+)\)/g,
          (_, low: string, high: string) => String((Number(low) + Number(high)) / 2));
        for (const input of new Set([line, concrete])) {
          for (const locale of ['zh-CN', 'zh-TW'] as const) {
            const localized = localizeStatLine(input, locale);
            expect(localized, locale + '/' + input).toMatch(/[\u3400-\u9fff]/);
            expect(localized, locale + '/' + input).not.toMatch(/[a-z]{3,}|\[[^\]]*\||\{\d+\}/i);
            expect(localized, locale + '/' + input).not.toContain('++');
            if (locale === 'zh-TW') expect(toTraditionalZh(localized)).toBe(localized);
            // A preview must preserve every range, rather than silently rolling it.
            for (const range of input.match(/\([+-]?[\d.]+-[+-]?[\d.]+\)/g) ?? []) {
              expect(localized, locale + '/' + input).toContain(range);
            }
          }
          expect(localizeStatLine(input, 'en')).toBe(input);
        }
      });
    });
  }
});

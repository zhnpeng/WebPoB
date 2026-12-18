import { describe, expect, it } from 'vitest';
import { getSampleBuild } from '@webpob/data';
import { formatItemToPobText, parseCatalystQualityProperty, parseItemText } from '../itemParser.js';
import { buildToPobXml, xmlToBuild } from '../pobCode.js';

describe('PoE 2 item pipeline overhaul (W1)', () => {
  describe('B1: structured item.modLines (6 buckets) & grantedSkills', () => {
    it('populates all 6 buckets and modLine metadata while keeping flat implicits/explicits intact', () => {
      const text = [
        'Rarity: RARE',
        'Overhaul Sceptre',
        'Stoic Sceptre',
        'Spirit: 160',
        'Sockets: S S',
        'Implicits: 4',
        '{buff}Grants Buff Effect',
        '{enchant}Allocates Crushing Fear',
        '{rune}Bonded: +20 to maximum Life',
        'Grants Skill: Level 19 Discipline',
        'Requires Class Monk',
        '{fractured}{tags:life}+80 to maximum Life',
        '{crafted}+30 to Strength',
        '{desecrated}+25% to Chaos Resistance',
        '{mutated}{corruptedRange:1.2}+50 to maximum Mana',
        '{unscalable}You can have any number of Companions of different types',
      ].join('\n');

      const item = parseItemText(text, 'overhaul-1', 'poe2')!;
      expect(item).not.toBeNull();
      expect(item.spiritBase).toBe(160);
      expect(item.implicits).toEqual([
        '+160 to Spirit',
        'Grants Buff Effect',
        'Allocates Crushing Fear',
        'Bonded: +20 to maximum Life',
        'Grants Skill: Level 19 Discipline',
      ]);
      expect(item.explicits).toEqual([
        'Requires Class Monk',
        '+80 to maximum Life',
        '+30 to Strength',
        '+25% to Chaos Resistance',
        '+60 to maximum Mana',
        'You can have any number of Companions of different types',
      ]);
      expect(item.grantedSkills).toEqual([{ name: 'Discipline', level: 19 }]);

      const buckets = item.modLines?.map((m) => m.bucket);
      expect(buckets).toEqual([
        'buff',
        'enchant',
        'rune',
        'implicit',
        'classRequirement',
        'explicit',
        'explicit',
        'explicit',
        'explicit',
        'explicit',
      ]);
      expect(item.modLines?.find((m) => m.bucket === 'rune')).toMatchObject({
        line: 'Bonded: +20 to maximum Life',
        bonded: true,
      });
      expect(item.modLines?.find((m) => m.line === '+80 to maximum Life')).toMatchObject({
        fractured: true,
        modTags: ['life'],
      });
      expect(item.modLines?.find((m) => m.line === '+30 to Strength')).toMatchObject({ crafted: true });
      expect(item.modLines?.find((m) => m.line === '+25% to Chaos Resistance')).toMatchObject({ desecrated: true });
      expect(item.modLines?.find((m) => m.line === '+60 to maximum Mana')).toMatchObject({
        mutated: true,
        corruptedRange: 1.2,
      });
      expect(item.modLines?.find((m) => m.line.includes('Companions'))).toMatchObject({ unscalable: true });
    });
  });

  describe('B2: PoE 2 CJK->EN normalization in parseItemText', () => {
    it('normalizes PoE 2 CJK item mods via normalizeStatLineToPoe2En without breaking PoE 1', () => {
      const zhPoe2 = [
        'Rarity: RARE',
        '极光戒指',
        'Gold Ring',
        'Implicits: 0',
        '暴击率提高 20%',
        '[CriticalDamageBonus|暴击伤害加成]提高 30%',
        '镶嵌的增幅器物品效果提高 40%',
        '击败时回复 2% 生命',
        '限定行者职业',
      ].join('\n');
      const poe2Item = parseItemText(zhPoe2, 'zh-poe2', 'poe2')!;
      expect(poe2Item.explicits).toEqual([
        'Requires Class Monk',
        '20% increased Critical Hit Chance',
        '30% increased Critical Damage Bonus',
        '40% increased effect of Socketed Augment Items',
        'Recover 2% of maximum Life on Kill',
      ]);
      expect(poe2Item.modLines?.find((m) => m.line === 'Requires Class Monk')?.bucket).toBe('classRequirement');

      const zhPoe1 = [
        'Rarity: RARE',
        '极光戒指',
        'Gold Ring',
        'Implicits: 0',
        '暴击率提高 20%',
      ].join('\n');
      const poe1Item = parseItemText(zhPoe1, 'zh-poe1', 'poe1')!;
      expect(poe1Item.explicits).toEqual(['20% increased Critical Strike Chance']);
    });
  });

  describe('B3 & B4: Runeforging Base Variants, {version:N} and {group:N} defaults', () => {
    it('honors Base Variant / Selected Base Variant / Base Type Id / {base:N} without leaking headers or inactive lines', () => {
      const text = [
        'Rarity: UNIQUE',
        'Synthetic Runeforged Gloves',
        'Iron Gauntlets',
        'Base Variant: Regular Base',
        'Base Variant: Runeforged',
        'Base Type Id: 2=Metadata/Items/Armours/Gloves/RuneforgedGloves',
        'Selected Base Variant: 2',
        '{base:1}Iron Gauntlets',
        '{base:2}Runeforged Iron Gauntlets',
        'Implicits: 2',
        '{base:1}+10 to Strength',
        '{base:2}+25 to Intelligence',
        '{base:1}+50 to Armour',
        '{base:2}+80 to maximum Life',
      ].join('\n');
      const item = parseItemText(text, 'rf-1', 'poe2')!;
      expect(item.baseName).toBe('Runeforged Iron Gauntlets');
      expect(item.implicits).toEqual(['+25 to Intelligence']);
      expect(item.explicits).toEqual(['+80 to maximum Life']);
      const all = [...item.implicits, ...item.explicits].join('\n');
      expect(all).not.toMatch(/Base Variant|Base Type Id|Iron Gauntlets/);
    });

    it('defaults to the latest Version when Selected Version is omitted and auto-detects {group:N} defaults', () => {
      const versioned = [
        'Rarity: UNIQUE',
        'Legacy Unique',
        'Gold Ring',
        'Version: Pre 0.2',
        'Version: Current',
        'Implicits: 0',
        '{version:1}+10 to maximum Life',
        '{version:2}+50 to maximum Life',
      ].join('\n');
      const vItem = parseItemText(versioned, 'ver-default', 'poe2')!;
      expect(vItem.explicits).toEqual(['+50 to maximum Life']);

      const grouped = [
        'Rarity: UNIQUE',
        'Grouped Unique',
        'Gold Ring',
        'Variant: Fire',
        'Variant: Cold',
        'Variant: Lightning',
        'Implicits: 0',
        '{variant:1}{group:1}+20% to Fire Resistance',
        '{variant:2}{group:1}+20% to Cold Resistance',
        '{variant:2}{group:2}+30 to Strength',
        '{variant:3}{group:2}+30 to Dexterity',
      ].join('\n');
      const gItem = parseItemText(grouped, 'grp-default', 'poe2')!;
      // Group 1 picks variant 1 (Fire), Group 2 picks first unused eligible variant 2 (Strength)
      expect(gItem.explicits).toEqual(['+20% to Fire Resistance', '+30 to Strength']);
    });
  });

  describe('B5: {corruptedRange:X} on fixed-value lines', () => {
    it('scales fixed-value lines with {corruptedRange:X} while respecting {unscalable} and preserving corruptedRange', () => {
      const text = [
        'Rarity: UNIQUE',
        'Corrupted Band',
        'Gold Ring',
        'Implicits: 0',
        '{corruptedRange:1.22}+100 to maximum Life',
        '{corruptedRange:1.22}{unscalable}+100 to maximum Mana',
        '{corruptedRange:0.85}20% increased Spell Damage',
      ].join('\n');
      const item = parseItemText(text, 'cr-fixed', 'poe2')!;
      expect(item.explicits).toEqual([
        '+122 to maximum Life',
        '+100 to maximum Mana',
        '17% increased Spell Damage',
      ]);
      expect(item.modLines?.[0]?.corruptedRange).toBe(1.22);
      expect(item.modLines?.[1]?.unscalable).toBe(true);
      expect(item.modLines?.[2]?.corruptedRange).toBe(0.85);
    });
  });

  describe('B6: item state flags, dual sockets, metadata & weapon types', () => {
    it('preserves doubleCorrupted, sanctified, mirrored, charmSlots, spiritBase (Sceptre only), and separate S/J sockets', () => {
      const sceptre = parseItemText(
        [
          'Item Class: Sceptres',
          'Rarity: RARE',
          'Vaal Relic',
          'Stoic Sceptre',
          'Spirit: 180',
          'Sockets: S S',
          'Sockets: J',
          'Charm Slots: 3',
          'Implicits: 0',
          'Desecrated Prefix',
          'Desecrated Suffix',
          '{mutated}+40 to Intelligence',
          'Twice Corrupted',
          'Sanctified',
          'Mirrored',
        ].join('\n'),
        'flags-1',
        'poe2',
      )!;
      expect(sceptre.corrupted).toBe(true);
      expect(sceptre.doubleCorrupted).toBe(true);
      expect(sceptre.sanctified).toBe(true);
      expect(sceptre.mirrored).toBe(true);
      expect(sceptre.charmSlots).toBe(3);
      expect(sceptre.spiritBase).toBe(180);
      expect(sceptre.sockets).toBe('S S');
      expect(sceptre.socketCount).toBe(2);
      expect(sceptre.jewelSocketCount).toBe(1);
      expect(sceptre.explicits).toEqual(['+40 to Intelligence']);
      expect(sceptre.modLines?.[0]?.mutated).toBe(true);

      // Non-Sceptre Spirit header must not pollute implicits
      const nonSceptre = parseItemText(
        ['Item Class: Body Armours', 'Rarity: RARE', 'Test Chest', 'Simple Robe', 'Spirit: 50', 'Implicits: 0', '+50 to maximum Life'].join('\n'),
        'non-sceptre',
        'poe2',
      )!;
      expect(nonSceptre.spiritBase).toBeUndefined();
      expect(nonSceptre.implicits).toEqual([]);
      expect(nonSceptre.explicits).toEqual(['+50 to maximum Life']);

      // Reversed socket line order (J before S) also preserves both
      const revSockets = parseItemText(
        ['Rarity: RARE', 'Socket Belt', 'Rawhide Belt', 'Sockets: J J', 'Sockets: S', 'Implicits: 0', '+30 to maximum Life'].join('\n'),
        'rev-sock',
        'poe2',
      )!;
      expect(revSockets.jewelSocketCount).toBe(2);
      expect(revSockets.socketCount).toBe(1);
      expect(revSockets.sockets).toBe('S');
    });

    it('classifies Spear, Flail, and Trap weapon types accurately', () => {
      const spear = parseItemText(
        'Item Class: Spears\nRarity: RARE\nTest Spear\nHunting Spear\nPhysical Damage: 20-40\nAttacks per Second: 1.5\nImplicits: 0',
        'w-spear',
        'poe2',
      )!;
      expect(spear.weaponStats?.weaponType).toBe('Spear');

      const flail = parseItemText(
        'Item Class: Flails\nRarity: RARE\nTest Flail\nSplintered Flail\nPhysical Damage: 20-40\nAttacks per Second: 1.3\nImplicits: 0',
        'w-flail',
        'poe2',
      )!;
      expect(flail.weaponStats?.weaponType).toBe('Flail');

      const trap = parseItemText(
        'Item Class: Traps\nRarity: RARE\nTest Trap\nSpike Trap\nPhysical Damage: 15-30\nAttacks per Second: 1.2\nImplicits: 0',
        'w-trap',
        'poe2',
      )!;
      expect(trap.weaponStats?.weaponType).toBe('Trap');
    });
  });

  describe('B7: clipboard hygiene, advanced copy & Implicits: N boundary', () => {
    it('parses Crossbow Reload Time into weaponStats.reloadTime and strips reminder text & Flask/Charm state lines', () => {
      const xbow = parseItemText(
        [
          'Item Class: Crossbows',
          'Rarity: RARE',
          'Storm Repeater',
          'Makeshift Crossbow',
          '--------',
          'Physical Damage: 50-100',
          'Critical Hit Chance: 5.00%',
          'Attacks per Second: 1.60',
          'Reload Time: 0.75 seconds (augmented)',
          '--------',
          '(Crossbows fire bolts loaded by bolt skills.)',
          '--------',
          '+40 to Dexterity',
        ].join('\n'),
        'xbow-1',
        'poe2',
      )!;
      expect(xbow.weaponStats?.weaponType).toBe('Crossbow');
      expect(xbow.weaponStats?.reloadTime).toBe(0.75);
      expect(xbow.implicits).toEqual([]);
      expect(xbow.explicits).toEqual(['+40 to Dexterity']);

      const flask = parseItemText(
        [
          'Item Class: Life Flasks',
          'Rarity: MAGIC',
          'Ultimate Life Flask',
          '--------',
          'Recovers 920 Life over 3 Seconds',
          'Consumes 10 of 70 Charges on use',
          'Currently has 70 Charges',
          '--------',
          '(Right click to drink. Can only hold charges while in belt.',
          'Refill at Wells or by killing monsters.)',
          '--------',
          '25% increased Amount Recovered',
        ].join('\n'),
        'flask-1',
        'poe2',
      )!;
      expect(flask.implicits).toEqual([]);
      expect(flask.explicits).toEqual(['25% increased Amount Recovered']);
    });

    it('attaches Ctrl+Alt+C advanced copy metadata to modLines and strips non-numeric enum ranges', () => {
      const adv = parseItemText(
        [
          'Item Class: Rings',
          'Rarity: RARE',
          'Advanced Band',
          'Gold Ring',
          '--------',
          '{ Fractured Prefix Modifier "Flaring" (Tier: 1) — Damage, Physical, Attack }',
          'Adds 10(8-12) to 20(18-24) Physical Damage to Attacks',
          '{ Desecrated Suffix Modifier "of Chaos" — Chaos, Resistance }',
          '+22(20-25)% to Chaos Resistance',
          '{ Vaal Unique Modifier — Damage, Elemental }',
          'Converts 50% of Fire(Fire-Cold) Damage to Lightning Damage',
          '{ Master Crafted Prefix Modifier "Upgraded" — Life }',
          '+45(40-50) to maximum Life',
        ].join('\n'),
        'adv-1',
        'poe2',
      )!;
      expect(adv.explicits).toEqual([
        'Adds 10 to 20 Physical Damage to Attacks',
        '+22% to Chaos Resistance',
        'Converts 50% of Fire Damage to Lightning Damage',
        '+45 to maximum Life',
      ]);
      expect(adv.modLines?.[0]).toMatchObject({ fractured: true, modTags: ['damage', 'physical', 'attack'] });
      expect(adv.modLines?.[1]).toMatchObject({ desecrated: true, modTags: ['chaos', 'resistance'] });
      expect(adv.modLines?.[2]).toMatchObject({ mutated: true, modTags: ['damage', 'elemental'] });
      expect(adv.modLines?.[3]).toMatchObject({ crafted: true, modTags: ['life'] });
    });

    it('preserves Implicits: N boundary when wrapped lines exist and guards Requires Class from consuming implicit slots', () => {
      const wrappedEn = [
        'Rarity: RARE',
        'Wrapped Boots',
        'Iron Greaves',
        'Implicits: 2',
        '{enchant}{rune}Bonded: 20% chance when collecting an Elemental Infusion to gain an',
        '{enchant}{rune}additional Elemental Infusion of the same type',
        '+60 to maximum Life',
      ].join('\n');
      const itemEn = parseItemText(wrappedEn, 'wrap-en', 'poe2')!;
      expect(itemEn.implicits).toEqual([
        'Bonded: 20% chance when collecting an Elemental Infusion to gain an additional Elemental Infusion of the same type',
      ]);
      expect(itemEn.explicits).toEqual(['+60 to maximum Life']);

      const wrappedZh = [
        'Rarity: RARE',
        '中文折行戒指',
        'Gold Ring',
        'Implicits: 2',
        '若你近期内有击败敌人，',
        '则攻击速度提高 15%',
        '+50 最大生命',
      ].join('\n');
      const itemZh = parseItemText(wrappedZh, 'wrap-zh', 'poe2')!;
      expect(itemZh.implicits).toEqual(["15% increased Attack Speed if you've Killed Recently"]);
      expect(itemZh.explicits).toEqual(['+50 to maximum Life']);

      const classReqGuarded = [
        'Rarity: UNIQUE',
        'Class Jewel',
        'Diamond',
        'Variant: Duelist',
        'Variant: Witch',
        'Selected Variant: 2',
        'Implicits: 1',
        '{variant:1}Requires Class Duelist',
        '{variant:2}Requires Class Witch',
        '+15 to Intelligence',
        '+30 to maximum Life',
      ].join('\n');
      const itemCls = parseItemText(classReqGuarded, 'cls-guard', 'poe2')!;
      expect(itemCls.implicits).toEqual(['+15 to Intelligence']);
      expect(itemCls.explicits).toEqual(['Requires Class Witch', '+30 to maximum Life']);
      expect(itemCls.modLines?.find((m) => m.line === 'Requires Class Witch')?.bucket).toBe('classRequirement');
    });
  });

  describe('B8: Catalyst canonicalization, defaults, sinistral/dextral & XML round-trip fidelity', () => {
    it('maps PoE 2 Catalyst display names to canonical PoB2 keys, defaults catalystQuality to 20, and scales Sinistral/Dextral', () => {
      expect(parseCatalystQualityProperty('Quality (Life Modifiers)', '+20%', 'poe2')).toEqual({
        catalyst: 'Flesh',
        catalystQuality: 20,
      });
      expect(parseCatalystQualityProperty('品质（生命词缀）', '+20%', 'poe2')).toEqual({
        catalyst: 'Flesh',
        catalystQuality: 20,
      });

      const fleshRing = parseItemText(
        [
          'Rarity: RARE',
          'Flesh Ring',
          'Gold Ring',
          'Quality (Life Modifiers): +20%',
          'Implicits: 0',
          '+80 to maximum Life',
        ].join('\n'),
        'cat-flesh',
        'poe2',
      )!;
      expect(fleshRing.catalyst).toBe('Flesh');
      expect(fleshRing.catalystQuality).toBe(20);
      expect(formatItemToPobText(fleshRing, 'poe2')).toContain('Catalyst: Flesh');

      const defaultQualRing = parseItemText(
        [
          'Rarity: RARE',
          'Sinistral Ring',
          'Gold Ring',
          'Catalyst: Sinistral',
          'Implicits: 0',
          '{prefix}+50 to maximum Life',
          '{suffix}+20% to Fire Resistance',
        ].join('\n'),
        'cat-sinistral',
        'poe2',
      )!;
      expect(defaultQualRing.catalyst).toBe('Sinistral');
      expect(defaultQualRing.catalystQuality).toBe(20);
      expect(defaultQualRing.explicits).toEqual(['+60 to maximum Life', '+20% to Fire Resistance']);

      const dextralRing = parseItemText(
        [
          'Rarity: RARE',
          'Dextral Ring',
          'Gold Ring',
          'Catalyst: Dextral',
          'CatalystQuality: 20',
          'Implicits: 0',
          '{prefix}+50 to maximum Life',
          '{suffix}+20% to Fire Resistance',
        ].join('\n'),
        'cat-dextral',
        'poe2',
      )!;
      expect(dextralRing.explicits).toEqual(['+50 to maximum Life', '+24% to Fire Resistance']);
    });

    it('round-trips Sanctified, Twice Corrupted, Mirrored, Sockets: J, Charm Slots, modLines tags, PoE 2 Magic names, and variantAlt2..5 through PoB XML', () => {
      const richItem = parseItemText(
        [
          'Rarity: RARE',
          'Rich Belt',
          'Rawhide Belt',
          'Sockets: S',
          'Sockets: J J',
          'Charm Slots: 3',
          'Implicits: 2',
          '{enchant}+10 to Strength',
          '{rune}+12% to Fire Resistance',
          '{fractured}+60 to maximum Life',
          '{crafted}+20 to Dexterity',
          '{desecrated}+15% to Chaos Resistance',
          '{mutated}+25 to Intelligence',
          'Mirrored',
          'Sanctified',
          'Twice Corrupted',
        ].join('\n'),
        'rich-belt',
        'poe2',
      )!;

      const exported = formatItemToPobText(richItem, 'poe2');
      expect(exported).toContain('Sockets: S J J');
      expect(exported).toContain('Charm Slots: 3');
      expect(exported).toContain('{enchant}+10 to Strength');
      expect(exported).toContain('{rune}+12% to Fire Resistance');
      expect(exported).toContain('{fractured}+60 to maximum Life');
      expect(exported).toContain('{crafted}+20 to Dexterity');
      expect(exported).toContain('{desecrated}+15% to Chaos Resistance');
      expect(exported).toContain('{mutated}+25 to Intelligence');
      expect(exported).toContain('Mirrored');
      expect(exported).toContain('Sanctified');
      expect(exported).toContain('Twice Corrupted');

      const reparsed = parseItemText(exported, 'rich-belt', 'poe2')!;
      expect(reparsed.jewelSocketCount).toBe(2);
      expect(reparsed.socketCount).toBe(1);
      expect(reparsed.charmSlots).toBe(3);
      expect(reparsed.mirrored).toBe(true);
      expect(reparsed.sanctified).toBe(true);
      expect(reparsed.doubleCorrupted).toBe(true);
      expect(reparsed.corrupted).toBe(true);
      expect(reparsed.implicits).toEqual(richItem.implicits);
      expect(reparsed.explicits).toEqual(richItem.explicits);
      expect(formatItemToPobText(reparsed, 'poe2')).toBe(exported);

      // PoE 2 Magic item display name preserved when resolved against canonical base
      const magicRing = parseItemText(
        'Rarity: MAGIC\nGlowing Gold Ring of the Fox\nImplicits: 0\n+20 to maximum Life',
        'magic-ring',
        'poe2',
      )!;
      expect(magicRing.name).toBe('Glowing Gold Ring of the Fox');
      expect(magicRing.baseName).toBe('Gold Ring');
      const magicExport = formatItemToPobText(magicRing, 'poe2');
      expect(magicExport.split('\n')[1]).toBe('Glowing Gold Ring of the Fox');
      const magicAgain = parseItemText(magicExport, 'magic-ring', 'poe2')!;
      expect(magicAgain.name).toBe('Glowing Gold Ring of the Fox');
      expect(magicAgain.baseName).toBe('Gold Ring');

      // Full XML round-trip preserving <Item variantAlt2..5>
      const sample = getSampleBuild('poe2');
      const xmlWithAlts = buildToPobXml(sample).replace(
        /<Items\b([^>]*)>/,
        `<Items$1>\n    <Item id="999" variant="1" variantAlt="2" variantAlt2="3" variantAlt3="4" variantAlt4="5" variantAlt5="6">\nRarity: UNIQUE\nMulti Variant Jewel\nDiamond\nVariant: V1\nVariant: V2\nVariant: V3\nVariant: V4\nVariant: V5\nVariant: V6\nImplicits: 0\n{variant:1}+1 to Strength\n{variant:2}+2 to Strength\n{variant:3}+3 to Strength\n{variant:4}+4 to Strength\n{variant:5}+5 to Strength\n{variant:6}+6 to Strength\n    </Item>`,
      );
      const parsedBuild = xmlToBuild(xmlWithAlts);
      const jewel = Object.values(parsedBuild.items).find((it) => it.name === 'Multi Variant Jewel')!;
      expect(jewel).toBeDefined();
      expect(jewel.explicits).toHaveLength(6);
      const reExportedXml = buildToPobXml(parsedBuild);
      expect(reExportedXml).toMatch(
        /variant="1" variantAlt="2" variantAlt2="3" variantAlt3="4" variantAlt4="5" variantAlt5="6"/,
      );
    });
  });
});

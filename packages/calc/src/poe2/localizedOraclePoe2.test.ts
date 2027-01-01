import { beforeAll, describe, expect, it } from 'vitest';
import { buildToPobXml, encodeBuildToPobCode, importBuildFromCode, parseItemText, xmlToBuild } from '@webpob/codec';
import { getTreeForGame } from '@webpob/data';
import { ModFlag } from '@webpob/core';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
import { prepareTriggerActivation } from '../calcOffence.js';
import { readFileSync } from 'node:fs';
import { parseModLines } from '../modParser.js';
import { canWieldTwoHandedMartialInOneHand, getActiveEquippedItems } from '../calcSharedHelpers.js';
import { resolveActiveFlaskSlots } from '../equipmentAndFlasks.js';
import { calculateBuild } from '../engine.js';
import { discoverGrantedSkills } from '../grantedSkills.js';
import { localizedCase, locales, pasteBuild, registerLocalizedItems } from '../localizedOracleFixtures.js';
import { registerOracleData } from '../oracleTestFixtures.js';
import { evaluateTimelessJewels } from '../timelessTreeRuntime.js';

beforeAll(registerOracleData);
beforeAll(registerLocalizedItems);

const rotation = 'poe2_loc_fb77_waistgate_lethal_draw_trinity_rotation';
const issue78 = 'poe2_loc_issue78_dueling_wand_and_storm_caster';

describe.each(locales)('PoE 2 1.0 clipboard / %s', lang => {
  it.each([
    ['3894_tri_pool', 1285, 4036, 58, 10678.06],
    ['1823_helmet_es', 1250, 3929, 95, 10603.5],
  ] as const)('applies Skyfall %s once on either input path', (suffix, life, mana, energyShield, dps) => {
    const entry = localizedCase('poe2_loc_skyfall_' + suffix);
    for (const amulet of [false, true]) {
      const build = pasteBuild(entry, lang, amulet);
      expect(build.items[build.equipped.Helmet!]!.explicits).toEqual(['+400 to maximum Mana']);
      const { offence, defence } = calculateBuild(build);
      expect(defence).toMatchObject({ life, mana, energyShield });
      expect(offence.totalDps).toBe(dps);
      if (amulet) delete build.equipped.Amulet;
      else build.config.customMods = build.config.customMods!.split('\n')[0]!;
      expect(calculateBuild(build).defence).toMatchObject({ life: 1250, mana: 3929, energyShield: 56 });
    }
  });

  it.each(['3894_tri_pool', '1823_helmet_es'])('matches the connected passive path for %s', suffix => {
    const entry = localizedCase('poe2_loc_skyfall_' + suffix);
    const build = pasteBuild(entry, lang);
    const path = entry.sample.passivePath!;
    const tree = getTreeForGame('poe2', '1_0');
    expect(build.tree.allocatedNodeIds).toContain(path[0]);
    for (let i = 1; i < path.length; i++) expect(tree.nodes[path[i - 1]!]!.adjacent).toContain(path[i]);
    build.tree.allocatedNodeIds.push(...path.slice(1, -1));
    const pools = () => {
      const { defence, offence } = calculateBuild(build);
      return [defence.life, defence.mana, defence.energyShield, offence.totalDps];
    };
    const custom = pools();
    build.config.customMods = build.config.customMods.split('\n')[0]!;
    expect(pools()).not.toEqual(custom);
    build.tree.allocatedNodeIds.push(path.at(-1)!);
    expect(pools()).toEqual(custom);
  });

  it('replays dual flasks, Onslaught, off-hand Parry, five Frenzy charges and 300 resonance', () => {
    const phase = (suffix: string) => pasteBuild(localizedCase(rotation + suffix), lang);
    const dual = phase('_dual');
    const haste = phase('_onslaught');
    const parry = phase('_parry');
    const zero = phase('_zero');
    const full = phase('');
    expect(resolveActiveFlaskSlots(dual).activeFlasks.map(f => f.slot)).toEqual(['Flask 1', 'Flask 2']);
    const one = structuredClone(dual);
    delete one.equipped.Belt;
    expect(resolveActiveFlaskSlots(one).activeFlasks.map(f => f.slot)).toEqual(['Flask 1']);
    expect(dual.items[dual.equipped['Flask 2']!]!).toMatchObject({
      quality: 20, explicits: ['150% increased Amount Recovered'],
    });
    parry.activeWeaponSet = 2;
    expect(getActiveEquippedItems(parry).map(row => row.item.name)).toContain('Greentusk');
    parry.activeWeaponSet = 1;
    expect(getActiveEquippedItems(parry).map(row => row.item.name)).toContain('Doomfletch');
    const { auraEnemyDb } = runCalcSetup(parry);
    expect(auraEnemyDb.more('DamageTaken', ModFlag.Attack)).toBe(1.5);
    expect(auraEnemyDb.flag('CannotEvade')).toBe(true);
    expect(runCalcSetup(full).db.getEvalContext().stats.FrenzyCharges).toBe(5);
    expect(zero.config.rawInputs!.configResonanceCount).toBe(0);
    expect(full.config.rawInputs!.configResonanceCount).toBe(300);
    const phases = [one, dual, haste, parry, zero, full].map(b => calculateBuild(b).offence);
    for (let i = 1; i < phases.length; i++) expect(phases[i]!.totalDps).toBeGreaterThan(phases[i - 1]!.totalDps);
    expect(phases[5]!.speed).toBeGreaterThan(phases[4]!.speed);
    expect(phases[5]!.totalDps).toBe(50613.1);
  });

  it('links both wand grants and previews fractured Elemental Discharge without inventing hits', () => {
    const build = pasteBuild(localizedCase(issue78 + '_wand'), lang);
    const wand = build.items[build.equipped['Weapon 1']!]!;
    expect(wand.grantedSkills?.map(g => g.name)).toEqual(['Spellslinger', 'Elemental Discharge']);
    expect(wand.modLines).toContainEqual({
      bucket: 'explicit', line: 'Trigger Elemental Discharge when you Consume Ignite', fractured: true,
    });
    expect(discoverGrantedSkills(build).map(g => [g.gem?.id, g.alreadyLinkedGroupId])).toEqual([
      ['poe2_spellslinger', build.skills[0]!.id],
      ['TriggeredElementalDischargeOnConsumeIgnitePlayer', build.skills[1]!.id],
    ]);
    build.mainSkillGroupId = build.skills[1]!.id;
    expect(calculateBuild(build).offence).toMatchObject({ averageHit: 930.05, speed: 0, hitDps: 0 });
  });

  it('applies the storm ring to the enemy only and counts five hits per second', () => {
    const build = pasteBuild(localizedCase(issue78), lang);
    expect(build.config.rawInputs!.conditionEnemyInYourStorm).toBe(true);
    const setup = runCalcSetup(build);
    const activation = prepareTriggerActivation(build, setup, runCalcDefence(build, setup));
    const storm = Object.values(activation.byKey).find(n => n.grantOwnerKey?.includes('ByrnabasTornadoColdPlayer'));
    expect(storm?.events).toMatchObject({ uses: 0, hits: 5 });
    const { offence, defence } = calculateBuild(build);
    expect(offence).toMatchObject({ speed: 0, averageHit: 85.88, hitDps: 429.41, fullDps: 429.41, totalDps: 85.88 });
    expect(defence).toMatchObject({ fireResist: -50, coldResist: -50, lightningResist: -50, effectiveHitPool: 949 });
    delete build.equipped['Ring 1'];
    expect(calculateBuild(build).offence).toMatchObject({ totalDps: 59.64, hitDps: 298.2 });
  });

  it.each([['Kulemak', 'Sacrifice of Loyalty'], ['Tecrod', 'Sacrifice of Blood']])(
    'conquers Eldritch Battery for %s', (conqueror, keystoneName) => {
      const build = pasteBuild(localizedCase('poe2_loc_undying_hate_' + conqueror.toLowerCase()), lang);
      const jewel = build.items[build.tree.socketedJewels![36130]!]!;
      const result = evaluateTimelessJewels([{ nodeId: 36130, jewel }], getTreeForGame('poe2', '1_0'),
        new Set(build.tree.allocatedNodeIds));
      expect(result.replacedKeystones).toMatchObject([{ replacedNodeId: 57513, conqueror, keystoneName }]);
    });
});

describe.each(locales)('PoE 2 endgame loadouts / %s', lang => {
  it.each(['ritualist_reflected_rings', 'giants_blood_swap'])('%s resolves the native 1.0 passive', id => {
    const row = localizedCase('poe2_loc_' + id);
    const passive = row.sample.locales[lang].passive!;
    const node = getTreeForGame('poe2', '1_0').nodes[passive.id]!;
    const stats = lang === 'en' ? node.stats : lang === 'zh-CN' ? node.statsZh! : node.statsZhTw!;
    expect(passive.name).toBe(lang === 'en' ? node.name.en : lang === 'zh-CN' ? node.name.zh : node.name.zhTw);
    expect(passive.lines.join('\n')).toBe(stats.join('\n'));
    const parse = (lines: string[]) => parseModLines(lines, 'Tree: ' + node.name.en, { game: 'poe2' })
      .map(({ name, type, value }) => [name, type, value]);
    expect(parse(passive.lines)).toEqual(parse([...node.stats]));
    if (passive.alternateLines) {
      // The unversioned TW pack splits Giant's Blood into three differently
      // worded lines. Keep that spelling separate from the 1.0 allocation.
      const pack = JSON.parse(readFileSync(new URL('../../../../apps/web/public/data/poe2-i18n-zh-TW.json', import.meta.url), 'utf8'));
      expect(passive.alternateLines).toEqual(pack.nodeStats[passive.id]);
      expect(parse(passive.alternateLines)).toContainEqual(parse([...node.stats])[0]);
    }
  });

  it('retains unavailable equipment on import without counting its bonuses', () => {
    const make = (id: string) => pasteBuild(localizedCase('poe2_loc_' + id), lang);
    const rings = make('ritualist_reflected_rings_ringsNo3');
    expect(rings.equipped['Ring 3']).toBe('imp_item_3');
    expect(getActiveEquippedItems(rings).map(r => r.slot)).not.toContain('Ring 3');
    const illegal = make('giants_blood_swap_giantNo');
    expect(illegal.equipped['Weapon 2']).toBe('imp_item_2');
    expect(canWieldTwoHandedMartialInOneHand(illegal)).toBe(false);
    expect(calculateBuild(illegal).defence).toMatchObject({ life: 1287, armour: 0, blockChance: 0, fireResist: -50 });
    const legal = make('giants_blood_swap_giantSwap');
    expect(canWieldTwoHandedMartialInOneHand(legal)).toBe(true);
    expect(legal.activeWeaponSet).toBe(2);
    expect(calculateBuild(legal).defence.blockChance).toBe(0);
    legal.activeWeaponSet = 1;
    expect(calculateBuild(legal)).toEqual(calculateBuild(make('giants_blood_swap')));
  });
});

describe.each(locales)('PoE 2 endgame share codes / %s', locale => {
  it('keeps rune, soul core, Desecrated life and weapon set contributions separate', () => {
    const entry = localizedCase('poe2_loc_tecrod_tribute_augments');
    const build = pasteBuild(entry, locale);
    const robe = build.equipped['Body Armour']!;
    const native = parseItemText(entry.sample.locales[locale].clipboard[3]!, robe, 'poe2')!;
    const shared = importBuildFromCode(encodeBuildToPobCode(build)).build;
    for (const current of [{ ...build, items: { ...build.items, [robe]: native } }, build, shared]) {
      expect(current.items[robe]!.runes).toEqual(['Desert Rune', 'Soul Core of Citaqualotl']);
      expect(current.items[robe]!.modLines).toEqual([
        { bucket: 'rune', line: '+14% to Fire Resistance' },
        { bucket: 'rune', line: '+6% to all Elemental Resistances' },
        { bucket: 'explicit', line: '+30 to maximum Life', desecrated: true },
      ]);
      expect(current.items[current.equipped['Weapon 2']!]!.modLines).toEqual([
        { bucket: 'explicit', line: '+30 to maximum Life' },
      ]);
      expect(current.skills[1]!.weaponSets).toEqual([2]);
      for (const set of [1, 2, 1] as const) {
        current.activeWeaponSet = set;
        const { db } = runCalcSetup(current);
        expect(db.sum('BASE', 'Tribute')).toBe(26);
        const fromSet = (stat: string) => db.rawMods(stat).filter(m => m.sourceWeaponSet === 1);
        expect(fromSet('Spirit')).toEqual(set === 1 ? [expect.objectContaining({ sourceSlot: 'Weapon 1', value: 130 })] : []);
        expect(fromSet('Life')).toEqual(set === 1 ? [expect.objectContaining({ sourceSlot: 'Weapon 2', value: 30 })] : []);
        const { defence, offence } = calculateBuild(current);
        const spirit = set === 1 ? 230 : 100;
        expect(defence).toMatchObject({
          spirit, spiritReserved: 0, spiritUnreserved: spirit, blockChance: set === 1 ? 26 : 0,
          life: set === 1 ? 1250 : 1218, energyShield: 74, fireResist: -30, coldResist: -44, lightningResist: -44,
        });
        expect(offence).toMatchObject({ manaCost: 40, lifeCost: 48, hitDps: 196.58, totalDps: 196.58 });
      }
    }
  });

  it('changes the same Rolling Slam between windup and impact without baking local damage twice', () => {
    const id = 'poe2_loc_rolling_slam_multihit';
    const build = pasteBuild(localizedCase(id), locale);
    const gem = build.skills[0]!.gems[0]!;
    expect(gem.skillIdAttr).toBe('RollingSlamPlayer');
    for (const suffix of ['_windup', '', '_physical', '_fire', '_plain', '']) {
      const entry = localizedCase(id + suffix);
      const { statSet, expected } = entry.step;
      gem.statSetIndex = statSet;
      const slot = build.equipped['Weapon 1']!;
      build.items[slot] = pasteBuild(entry, locale).items[slot]!;
      const shared = importBuildFromCode(encodeBuildToPobCode(build)).build;
      for (const copy of [build, shared, xmlToBuild(buildToPobXml(shared))]) {
        expect(copy.skills[0]!.gems[0]!.statSetIndex).toBe(statSet);
        const { offence } = calculateBuild(copy);
        expect(offence.mainSkillName.en).toBe('Rolling Slam');
        expect(offence.hitDps).toBeCloseTo(expected.TotalDPS!, 2);
        expect(offence.totalDps).toBeCloseTo(expected.CombinedDPS!, 2);
        expect(offence.averageHit).toBeCloseTo(expected.AverageDamage!, 2);
        expect(offence.igniteDps).toBeCloseTo(expected.IgniteDPS!, 6);
      }
    }
  });
});

import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  filterItemMods,
  modBelongsToPool,
  getEssencesForGame,
  getItemModById,
  getItemModsForGame,
  registerItemMods,
  evaluateModSpawnTag,
  loadOfficialItemMods,
  type CompactItemModEntry,
  type CompactItemModsPayload,
} from './itemMods.js';
import { baseMatchesEquipmentSlot, getBaseItemStats, registerBaseItems, type CompactBaseItemsPayload } from './baseItems.js';
import { getCraftMetaForGame, loadOfficialCraftMeta, registerCraftMeta, type CraftMetaPayload } from './craftMeta.js';
import type { CompactUniquesPayload } from './uniques.js';


const currentDir = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DATA_DIR = path.resolve(currentDir, '../../../apps/web/public/data');

describe('PoE 2 1.0 crafting data contracts', () => {
  const readData = <T>(file: string): T => JSON.parse(fs.readFileSync(path.join(PUBLIC_DATA_DIR, file), 'utf8')) as T;

  it.each([
    ['GlobalSpellGemsLevel3', 'GlobalProjectileSkillGemLevel3'],
    ['CorruptionGlobalColdSpellGemsLevel1', 'CorruptionGlobalChaosSpellGemsLevel1'],
  ])('exports the shared exclusion family for %s and %s', (first, second) => {
    registerItemMods(readData<CompactItemModsPayload>('poe2-item-mods.json'));
    const a = getItemModById(first)!;
    const b = getItemModById(second)!;
    expect(a.g).not.toBe(b.g);
    for (const mod of [a, b]) {
      expect(mod.families).toContain('IncreaseSocketedGemLevel');
      expect(mod.sz?.[0]).toMatch(/[\u4e00-\u9fff]/);
      expect(mod.stw?.[0]).toMatch(/[\u4e00-\u9fff]/);
      expect(mod.wk?.length).toBeGreaterThan(0);
    }
  });

  it('resolves every Transcendent Limb modifier with its trade stat and localized lines', () => {
    const payload = readData<CompactItemModsPayload>('poe2-item-mods.json');
    registerItemMods(payload);
    const ids = ['IncursionMaligarosPerfectionArm'];
    for (let number = 1; number <= 6; number++) {
      ids.push(`IncursionArm${number}`, `IncursionLeg${number}`);
    }
    expect(payload.counts.limb).toBe(ids.length);
    expect(filterItemMods({ pool: 'limb' })).toHaveLength(ids.length);
    expect(getItemModById('IncursionArm4')).toMatchObject({
      p: 'limb', tags: ['caster', 'curse'], th: ['stat_2353576063'],
    });
    for (const id of ids) {
      const mod = getItemModById(id);
      expect(mod, id).toMatchObject({ p: 'limb', th: [expect.stringMatching(/^stat_\d+$/)] });
      expect(mod?.s, id).toEqual([expect.stringMatching(/[a-z]/i)]);
      for (const lines of [mod?.sz, mod?.stw]) {
        expect(lines, id).toEqual([expect.stringMatching(/[\u4e00-\u9fff]/)]);
        expect(lines?.join('\n'), id).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
      }
    }
  });

  it('links all Cultivated modifiers to Vaal Uniques without entering natural affix pools', () => {
    const payload = readData<CompactItemModsPayload>('poe2-item-mods.json');
    registerItemMods(payload);
    const mods = filterItemMods({ pool: 'cultivated' });
    expect(payload.counts.cultivated).toBe(231);
    expect(mods).toHaveLength(231);
    for (const mod of mods) {
      expect(mod.id).toMatch(/^UniqueMutated/);
      expect(mod).toMatchObject({ t: 'E', w: {}, wk: [['default', 0]] });
      expect(mod.g).toBeTruthy();
      expect(mod.tags).toBeDefined();
      expect(evaluateModSpawnTag(mod, ['default', 'ring', 'weapon', 'armour']).canSpawn).toBe(false);
    }
    const entries = readData<CompactUniquesPayload>('poe2-uniques.json').uniques.filter(u => u.cultivated);
    expect(entries).toHaveLength(52);
    expect(new Set(entries.flatMap(u => u.cultivated!.mods))).toEqual(new Set(mods.map(m => m.id)));
    for (const item of entries) {
      expect(item.cultivated!.mutatable!.length, item.en).toBeGreaterThan(0);
      for (const choice of [item, ...(item.variants ?? [])]) {
        const contract = choice.cultivated!;
        expect(new Set(contract.mods).size).toBe(contract.mods.length);
        for (const index of contract.mutatable!) {
          const line = (choice.er ?? choice.e)[index]!;
          expect(choice.e[index], item.en).toBeTruthy();
          expect((choice.modTags?.[line] ?? item.modTags?.[line] ?? '').split(',')).not.toContain('unmutatable');
        }
      }
    }
    const contract = (name: string) => entries.find(u => u.en === name)!.cultivated!;
    expect(contract("Atziri's Splendour").mutatable).toEqual([1, 2, 3, 4, 5]);
    expect(contract("Atziri's Contempt").mutatable).toEqual([0, 1, 2, 3, 4]);
    expect(contract('Mask of the Stitched Demon').mutatable).toEqual([0, 1, 3]);
    expect(contract("Zalatl's Ire").mods).toHaveLength(5);
    expect(contract('Demon Stitcher').mods).toContain('UniqueMutatedVaalSelfSacrificedGainedAsEnergyShield1');
    expect(contract('Rathpith Globe').mods).toEqual(expect.arrayContaining([
      'UniqueMutatedVaalMinionDamageAndCritPerLife1', 'UniqueMutatedVaalDamageOverTimeAndDecayPerLife1',
    ]));
  });

  it('maps each live Alloy to one named currency and exposes Vaal Cultivation', () => {
    const meta = readData<CraftMetaPayload>('poe2-craft-meta.json');
    const { mods } = readData<CompactItemModsPayload>('poe2-item-mods.json');
    expect(meta.currencies.find(c => c.id === 'VaalCultivationOrb')).toMatchObject({
      en: 'Vaal Cultivation Orb', zh: '瓦尔培育宝珠', zhTw: '瓦爾栽培寶珠', operation: 'vaal_cultivate',
    });
    const alloys = meta.alloyCurrencies!;
    expect(alloys.map(a => a.id)).toEqual(Array.from({ length: 13 }, (_, i) => 'CurrencyVerisiumAlloy' + (i + 1)));
    expect(alloys.every(a => a.zh && a.zhTw && a.en && a.mods.length)).toBe(true);
    expect(alloys.find(a => a.zh === '迅捷合金')?.mods).toContain('AlloyAttackSpeedRing1');
    expect(alloys.flatMap(a => a.mods).sort()).toEqual(mods.filter(m => m.p === 'alloy' && Object.keys(m.w).length).map(m => m.id).sort());
  });

  it('retains all 51 upstream Charm IDs, sharing Flask rows without duplicates', () => {
    const payload = readData<CompactItemModsPayload>('poe2-item-mods.json');
    const expected = [
      'FlaskChargesAddedIncreasePercent1', 'FlaskChargesAddedIncreasePercent2_',
      'FlaskChargesAddedIncreasePercent3_', 'FlaskChargesAddedIncreasePercent4_',
      'FlaskChargesAddedIncreasePercent5__', 'FlaskChargesAddedIncreasePercent6',
      'FlaskExtraCharges1', 'FlaskExtraCharges2__', 'FlaskExtraCharges3_',
      'FlaskExtraCharges4__', 'FlaskExtraCharges5', 'FlaskExtraCharges6',
      'FlaskChargesUsed1', 'FlaskChargesUsed2', 'FlaskChargesUsed3__',
      'FlaskChargesUsed4__', 'FlaskChargesUsed5', 'FlaskChargesUsed6',
      ...Array.from({ length: 3 }, (_, i) => `FlaskChanceRechargeOnKill${i + 1}`),
      ...Array.from({ length: 3 }, (_, i) => `FlaskFillChargesPerMinute${i + 1}`),
      ...Array.from({ length: 5 }, (_, i) => `CharmIncreasedDuration${i + 1}`),
      ...Array.from({ length: 8 }, (_, i) => `CharmGainLifeOnUse${i + 1}`),
      ...Array.from({ length: 8 }, (_, i) => `CharmGainManaOnUse${i + 1}`),
      ...Array.from({ length: 6 }, (_, i) => `CharmGuardWhileActive${i + 1}`),
    ];
    const charms = payload.mods.filter(mod => modBelongsToPool(mod, 'charm'));
    expect(charms.map(mod => mod.id).sort()).toEqual(expected.sort());
    expect(new Set(payload.mods.map(mod => mod.id)).size).toBe(payload.mods.length);
    expect(payload.counts.charm).toBe(51);
    const shared = charms.filter(mod => mod.p === 'flask');
    expect(shared).toHaveLength(24);
    for (const mod of shared) expect(mod.pools).toEqual(['flask', 'charm']);
    registerItemMods(payload);
    expect(filterItemMods({ pool: 'charm' })).toEqual(charms);
    expect(filterItemMods({ pool: ['flask', 'charm'] })).toHaveLength(105);
  });

  it('preserves the complete base viewer snapshot and official Tencent labels', () => {
    const { bases, count } = readData<CompactBaseItemsPayload>('poe2-bases.json');
    const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    expect(count).toBe(1861);
    expect(Object.keys(bases)).toHaveLength(1861);
    expect(Object.values(bases).every(base => Boolean(base.zh))).toBe(true);
    expect(digest(Object.fromEntries(Object.entries(bases).map(([name, base]) => [name, base.zh]))))
      .toBe('0f994fcddfd9645759726249b3192540b3cd0e9af472acbebfd79083a2d8bc98');
    // Includes the 1.0.1 Verisium bases, newly synced visible PoB2 bases, and updated endgame requirements.
    const fields = ['w', 'we', 'a', 'i', 'r', 'g'] as const;
    expect(digest(Object.fromEntries(Object.entries(bases).map(([name, base]) =>
      [name, Object.fromEntries(fields.filter(key => key in base).map(key => [key, base[key]]))]))))
      .toBe('d19382ded448e965bbbd17aa8af8ac3dbb46f17d2f63379cf9a3ef0d46d11818');
    expect(bases['Fists of Stone']!.i).toContain('per 2 player levels');
    for (const [name, tag] of [['Runeforged Studded Boots', 'maraketh_basetype'], ['Shrine Sceptre', 'lightning_implicit_skill']] as const) {
      expect(bases[name]!.g).not.toContain(tag);
      expect(bases[name]!.tg).not.toContain(tag);
    }
    expect(Object.values(bases).filter(base => base.rq && typeof base.sk === 'number' && base.tg)).toHaveLength(1844);
    // Newly synced visible PoB2 bases, Prospero's Coin tg fix, and Runeforged/Runemastered g coverage.
    for (const [name, expectedType, expectedSk, requiredTag] of [
      ['Searing Wand', 'Wand', 3, 'wand'],
      ['Ring', 'Ring', 0, 'ring'],
      ['Runeforged Piercing Crossbow', 'Crossbow', 4, 'ranged'],
      ['Runeforged Glass Shank', 'Dagger', 3, 'runeforged'],
      ['Runeforged Crone Knife', 'Dagger', 3, 'runeforged'],
      ['Runeforged Bloodletting Dagger', 'Dagger', 3, 'runeforged'],
    ] as const) {
      const entry = bases[name];
      expect(entry, name).toBeDefined();
      expect(entry!.t, name).toBe(expectedType);
      expect(entry!.zh, name).toMatch(/[\u4e00-\u9fff]/);
      expect(entry!.sk, name).toBe(expectedSk);
      expect(entry!.g, name).toContain(requiredTag);
      expect(entry!.tg, name).toContain(requiredTag);
    }
    expect(bases["Prospero's Coin"]!.tg).toEqual(['prosperos_coin']);
    for (const [name, base] of Object.entries(bases)) {
      if (name.startsWith('Runeforged ') || name.startsWith('Runemastered ') || base.tg?.includes('runeforged')) {
        expect(base.g, name).toContain('runeforged');
      }
    }
  });

  it('keeps every numeric roll and strips client markup in all 4,075 trilingual mods', () => {
    const { mods, essences } = readData<CompactItemModsPayload>('poe2-item-mods.json');
    expect(mods).toHaveLength(4075);
    const modIds = new Set(mods.map(m => m.id));
    for (const ess of essences) {
      for (const [cls, modId] of Object.entries(ess.mods)) {
        expect(modIds.has(modId), `${ess.id}[${cls}] -> ${modId}`).toBe(true);
      }
    }
    const rolls = (lines: string[]) => (lines.join('\n').match(/\([+-]?\d+(?:\.\d+)?-[+-]?\d+(?:\.\d+)?\)/g) ?? []).sort();
    for (const mod of mods) {
      for (const key of ['s', 'sz', 'stw'] as const) {
        expect(mod[key]?.length, `${mod.id}.${key}`).toBeGreaterThan(0);
        expect(rolls(mod[key]!), `${mod.id}.${key} roll values`).toEqual(rolls(mod.s));
        expect(mod[key]!.join('\n'), `${mod.id}.${key} markup`).not.toMatch(/\{\d+(?::[^}]*)?\}|\[[^\]]+\]/);
      }
    }
    for (const id of ['BerserkInfluenceRageLossDelay2', 'AbyssModGlovesUlamanSuffixIncisionChance', 'AbyssModGlovesAmanamuSuffixDazeChance', 'JewelDazeBuildup', 'JewelIncisionChance', 'MoreSpellDamageOnWeapon1', 'TrapCooldownRecoveryWeapon1']) {
      const mod = mods.find(mod => mod.id === id)!;
      expect(rolls(mod.s), id).toHaveLength(1);
      for (const key of ['sz', 'stw'] as const) {
        expect(mod[key]!.join(' '), id).toMatch(/[\u3400-\u9fff]/);
        expect(mod[key], id).not.toEqual(mod.s);
      }
    }
    const shield = mods.find(mod => mod.id === 'AbyssModShieldUlamanSuffixLightningTakenAsPhysAndGlancingWhileActiveBlocking')!;
    for (const key of ['s', 'sz', 'stw'] as const) expect(shield[key]?.[1]).toContain('(8-15)%');
  });

  it('retains all 74 live Bloodforged suffixes including disabled and zero-valued rows', () => {
    const payload = readData<CompactItemModsPayload>('poe2-item-mods.json');
    const blood = payload.mods.filter(mod => modBelongsToPool(mod, 'bloodforged'));
    expect(blood).toHaveLength(74);
    expect(payload.counts.bloodforged).toBe(74);
    expect(blood.every(mod => mod.id.startsWith('Conquerors') && mod.t === 'S' && mod.lv === 65 && mod.g && mod.wk?.length)).toBe(true);
    expect(blood.filter(mod => Object.keys(mod.w).length === 0)).toHaveLength(3);
    for (const mod of blood) expect(mod.w).toEqual(Object.fromEntries(mod.wk!.filter(([, weight]) => weight > 0)));
    // Snapshot the 1.0.1 live table's complete ID/level/ordered-weight projection.
    // This catches row replacement or lost exclusions even when counts agree.
    expect(createHash('sha256').update(JSON.stringify(blood.map(mod => ({ id: mod.id, lv: mod.lv, wk: mod.wk })))).digest('hex'))
      .toBe('135c010cccb85130332291c9d506ba9c6e5685b0abb14d2693c4d9ff2cc72d24');
    const get = (id: string) => blood.find(mod => mod.id === id)!;
    expect(get('ConquerorsMarakethRingReservationEfficiency1').s).toEqual(['(5-10)% increased Reservation Efficiency of Skills']);
    expect(get('ConquerorsMeleeStrikesSplash1').s).toEqual(['Strikes deal Splash Damage']);
    expect(get('ConquerorsGlovesBlindEffect1').s).toEqual(['(40-50)% increased Blind Effect']);
    expect(get('ConquerorsSceptreAlliesGainRage1').s.join(' ')).toContain('3 Rage per second');
    const openingLeech = get('ConquerorsAmuletOpeningStrikeLeech1');
    expect(openingLeech.s).toEqual(['Opening Blows Leech 30% of Physical Attack Damage as Life']);
    expect(openingLeech.sz).toEqual(['起手重击将物理攻击伤害的 30% 转化为生命偷取']);
    expect(openingLeech.stw).toEqual(['起手打擊會偷取等同於30%的物理攻擊傷害為生命']);
    expect(openingLeech.tags).toContain('conquerors_vampire_mod');
    // Every single Bloodforged mod must carry a canonical Conqueror faction tag.
    const factionTags = new Set(['conquerors_karui_mod', 'conquerors_ezomyte_mod', 'conquerors_maraketh_mod', 'conquerors_vampire_mod']);
    for (const mod of blood) {
      expect(mod.tags?.some(tag => factionTags.has(tag)), `${mod.id} missing faction tag`).toBe(true);
    }
    expect(get('ConquerorsGlovesApplyHauntedOnBlind1').s.join(' ')).toContain('6 seconds');
    expect(get('ConquerorsBowPoisonOnHit1').s.join(' ')).toContain('Always Poison');
  });

  it('ships 18 Conqueror marks, 26 catalysts, 30 official Omens, Vaal, Chance and quality currencies', () => {
    const meta = readData<CraftMetaPayload>('poe2-craft-meta.json');
    expect(meta.currencies).toHaveLength(28);
    expect(meta.currencies.find(c => c.id === 'OrbofChance')).toMatchObject({
      operation: 'chance', en: 'Orb of Chance',
    });
    expect(meta.currencies.find(c => c.id === 'ArchitectsOrb')).toMatchObject({
      operation: 'vaal', en: "Architect's Orb", zh: '建筑师宝珠', zhTw: '建築師寶珠',
      descEn: expect.stringContaining('Twice Corrupted'),
    });
    expect(meta.currencies.find(c => c.id === 'CurrencyCorrupt')).toMatchObject({ operation: 'vaal', zh: '瓦尔宝珠' });
    expect(meta.currencies.find(c => c.id === 'QualityCurrency')).toBeUndefined();
    for (const target of ['weapon', 'armour', 'caster', 'flask']) expect(meta.currencies.some(c => c.qualityTarget === target)).toBe(true);
    expect(meta.catalysts).toHaveLength(26);
    expect(meta.catalysts.filter(c => c.targetCategory === 'jewellery')).toHaveLength(13);
    const refined = meta.catalysts.filter(c => c.targetCategory === 'jewel');
    expect(refined).toHaveLength(13);
    expect(refined.every(c => c.id.startsWith('CurrencyJewelQuality') && c.zh.startsWith('精炼'))).toBe(true);
    expect(meta.omens).toHaveLength(30);
    expect(meta.omens.find(o => o.id === 'OmenofRecombination')).toMatchObject({
      operation: 'recombine', luckyRecombine: true,
    });
    expect(meta.omens.every(omen => omen.zh.endsWith('预兆'))).toBe(true);
    expect(meta.omens.find(o => o.id === 'OmenofSanctification')).toMatchObject({ operation: 'divine', sanctify: true, zh: '神圣预兆' });
    expect(meta.omens.find(o => o.id === 'OmenofPutrefaction')).toMatchObject({ operation: 'desecrate', putrefyCorrupt: true, zh: '腐烂预兆' });
    for (const pair of [
      ['OmenofSinistralAlchemy', 'OmenofDextralAlchemy'],
      ['OmenofSinistralCoronation', 'OmenofDextralCoronation'],
      ['OmenoftheBlessed', 'OmenofSanctification'],
    ]) {
      expect(meta.omens.find(o => o.id === pair[0])?.exclusiveGroup).toBe(meta.omens.find(o => o.id === pair[1])?.exclusiveGroup);
    }
    expect(meta.omens.find(o => o.id === 'OmenoftheBlessed')?.exclusiveGroup).toBe('divine-transform');
    expect(meta.marks).toHaveLength(18);
    const marks = meta.marks!;
    expect(marks.filter(mark => mark.kind === 'upgrading_forgemark')).toHaveLength(3);
    expect(marks.filter(mark => mark.kind === 'bloodmark')).toHaveLength(5);
    for (const mark of marks) {
      expect(mark.en && mark.zh && mark.zhTw && mark.descEn && mark.descZh && mark.descZhTw).toBeTruthy();
      expect(mark.descZh).not.toMatch(/(?<!鲜)血印|锻造印记/);
      if (mark.kind === 'upgrading_forgemark') expect(mark).toMatchObject({ minLevel: 0, maxItemLevel: 35 });
      if (mark.kind === 'forgemark') expect(mark.minLevel).toBe({ normal: 0, greater: 35, perfect: 50 }[mark.tier!]);
      if (mark.kind === 'bloodmark') expect(mark).toMatchObject({ sideRestriction: 'S', minLevel: 0 });
    }
    for (const [suffix, targetGroup, bloodforgedFaction] of [['Karui', 'weapon', 'karui'], ['Ezomyte', 'armour', 'ezomyte'], ['Maraketh', 'jewellery', 'maraketh'], ['VampireJewellery', 'amulet_belt', 'vampire'], ['VampireJewel', 'jewel', 'vampire']]) {
      expect(marks.find(mark => mark.id === `ConquerorsReforge${suffix}`)).toMatchObject({ targetGroup, bloodforgedFaction });
    }
    expect(Object.keys(meta.verisiumTransforms ?? {})).toHaveLength(560);
    const knownBases = new Set(Object.keys(readData<CompactBaseItemsPayload>('poe2-bases.json').bases));
    for (const [src, targets] of Object.entries(meta.verisiumTransforms ?? {})) {
      expect(targets, src).toEqual([...new Set(targets)].sort());
      for (const target of targets) expect(knownBases.has(target), `${src} -> ${target}`).toBe(true);
    }
    expect(meta.verisiumTransforms?.['Aberrant Sledge']).toEqual(['Runemastered Aberrant Sledge']);
    expect(meta.verisiumTransforms?.['Sanctuary Sword']).toEqual(['Runeforged Sanctuary Sword']);
    expect(meta.verisiumTransforms?.['Shortsword']).toEqual(['Runeforged Shortsword']);
    expect(meta.verisiumTransforms?.['Studded Boots']).toEqual(['Runeforged Studded Boots', 'Runemastered Studded Boots']);
    expect(meta.verisiumTransforms?.['Piercing Crossbow']).toEqual(['Runeforged Piercing Crossbow']);
    expect(meta.verisiumTransforms?.['Glass Shank']).toEqual(['Runeforged Glass Shank']);
    expect(meta.verisiumTransforms?.['Crone Knife']).toEqual(['Runeforged Crone Knife']);
    expect(meta.verisiumTransforms?.['Bloodletting Dagger']).toEqual(['Runeforged Bloodletting Dagger']);
  });

  it('retains every essence class map and trilingual name from 1.0', () => {
    const payload = readData<CompactItemModsPayload>('poe2-item-mods.json');
    expect(payload.essences.every(ess => Boolean(ess.en && ess.zh && ess.zhTw && ess.tier))).toBe(true);
    const classes = new Set(payload.essences.flatMap(ess => Object.keys(ess.mods)));
    for (const key of ['TrapTool', 'TowerShield', 'CrestShield', 'Targe', 'Buckler', 'Warstaff', 'One Hand Sword', 'Two Hand Sword', 'One Hand Axe', 'Two Hand Axe', 'Dagger', 'Flail', 'Talisman']) {
      expect(classes.has(key), key).toBe(true);
    }
    const abrasion = payload.essences.find(ess => ess.id === 'CurrencyLesserEssencePhysical')!;
    expect(abrasion.mods.TrapTool).toBe('LocalAddedPhysicalDamageTwoHand2');
    expect(abrasion.mods['Two Hand Sword']).toBe(abrasion.mods.Warstaff);
    for (const [essId, expectedMod] of [
      ['CurrencyLesserEssenceAttack', 'LocalIncreasedAccuracy3'],
      ['CurrencyEssenceAttack', 'LocalIncreasedAccuracy5'],
      ['CurrencyGreaterEssenceAttack', 'IncreasedAccuracy7'],
      ['CurrencyPerfectEssenceSpeed', 'EssenceOnslaughtonKill1'],
      ['CurrencyLesserEssenceCritical', 'LocalIncreasedCriticalStrikeChance2'],
      ['CurrencyEssenceCritical', 'LocalIncreasedCriticalStrikeChance3'],
      ['CurrencyGreaterEssenceCritical', 'LocalIncreasedCriticalStrikeChance4'],
    ] as const) {
      expect(payload.essences.find(ess => ess.id === essId)?.mods.TrapTool, essId).toBe(expectedMod);
    }
    const body = payload.essences.find(ess => ess.id === 'CurrencyLesserEssenceLife')!;
    expect(body.mods.TowerShield).toBe('IncreasedLife3');
    expect(body.mods.Buckler).toBe(body.mods.TowerShield);
    expect(payload.mods.some(mod => mod.at?.includes('no_cold_spell_mods'))).toBe(true);
    expect(payload.mods.some(mod => mod.wk?.some(([tag]) => tag === 'trap'))).toBe(true);
    expect(payload.mods.some(mod => mod.wk?.some(([tag]) => tag === 'sword'))).toBe(true);
    for (const mod of payload.mods) {
      if (mod.wk) expect(mod.w).toEqual(Object.fromEntries(mod.wk.filter(([, weight]) => weight > 0)));
      if (mod.sz) expect(mod.sz.join('\n'), mod.id).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
      if (mod.stw) expect(mod.stw.join('\n'), mod.id).not.toMatch(/\[[^\]]+\|[^\]]+\]/);
    }
  });

  it('honors first-match-wins zero exclusions and default spawn weights', () => {
    const mod: CompactItemModEntry = { id: 'Synthetic', p: 'item', t: 'P', lv: 1, g: 'Synthetic', s: ['+1 to maximum Life'], w: { ring: 100, default: 10 }, wk: [['no_life_mods', 0], ['ring', 100], ['default', 10]] };
    expect(evaluateModSpawnTag(mod, ['no_life_mods', 'ring'])).toEqual({ canSpawn: false, matchedTag: 'no_life_mods', rawWeight: 0 });
    expect(evaluateModSpawnTag(mod, new Set(['ring']))).toEqual({ canSpawn: true, matchedTag: 'ring', rawWeight: 100 });
    expect(evaluateModSpawnTag(mod, [])).toEqual({ canSpawn: true, matchedTag: 'default', rawWeight: 10 });
    expect(evaluateModSpawnTag({ ...mod, wk: [['default', 0]], w: {} }, ['ring']).canSpawn).toBe(false);
    expect(evaluateModSpawnTag({ ...mod, wk: undefined }, ['ring']).rawWeight).toBe(100);
  });

  it('exposes current base crafting metadata without losing viewer fields', () => {
    const bases = readData<CompactBaseItemsPayload>('poe2-bases.json');
    const meta = readData<CraftMetaPayload>('poe2-craft-meta.json');
    expect(bases.count).toBe(1861);
    expect(Object.keys(meta.extraBases ?? {})).toHaveLength(18);
    registerBaseItems(bases);
    const trap = getBaseItemStats('Basket Trap', 0, 'poe2')!;
    expect(trap.itemType).toBe('Trap');
    expect(trap.itemClass).toBe('Trap');
    expect(trap.tags).toContain('trap');
    expect(trap.tags).toContain('ezomyte_basetype');
    expect(trap.craftTags).toEqual(['ranged', 'trap', 'two_hand_weapon', 'twohand', 'weapon']);
    expect(getBaseItemStats('Crude Bow', 0, 'poe2')?.socketLimit).toBe(4);
    expect(getBaseItemStats('Aegis Buckler', 0, 'poe2')?.subType).toBe('Evasion');
    expect(meta.extraBases?.['Lesser Life Flask']).toMatchObject({ c: 'Life Flask', sk: 0 });
    expect(meta.extraBases?.['Lesser Mana Flask']).toMatchObject({ c: 'Mana Flask', sk: 0 });
    expect(baseMatchesEquipmentSlot('Flask 1', { itemType: 'Life Flask', itemClass: 'Life Flask' }, 'poe2')).toBe(true);
    expect(baseMatchesEquipmentSlot('Flask 2', { itemType: 'Mana Flask', itemClass: 'Mana Flask' }, 'poe2')).toBe(true);
    expect(bases.bases['Anemic Flask']).toBeUndefined();
    expect(meta.extraBases?.['Anemic Flask']).toBeUndefined();
    expect(bases.bases['Aegis Quarterstaff']?.t).toBe('Quarterstaff');
    expect(bases.bases['Aegis Quarterstaff']?.tg).toContain('warstaff');
  });

  it('accepts legacy aliases and distinct viewer and crafting metadata', () => {
    registerBaseItems({ game: 'poe2', count: 2, bases: {
      'Synthetic Legacy Base': { c: 'Warstaff', tg: ['warstaff'], st: 'Warstaff', rq: [60, 20, 30, 0], sk: 4 },
      'Synthetic Dual Base': { t: 'Quarterstaff', c: 'Warstaff', g: ['viewer'], tg: ['craft'], sk: 0 },
    } });
    expect(getBaseItemStats('Synthetic Legacy Base', 0, 'poe2')).toMatchObject({ itemType: 'Warstaff', itemClass: 'Warstaff', craftTags: ['warstaff'], tags: ['warstaff'], subType: 'Warstaff', socketLimit: 4, req: { level: 60, str: 20, dex: 30, int: 0 } });
    expect(getBaseItemStats('Synthetic Dual Base', 0, 'poe2')).toMatchObject({ itemType: 'Quarterstaff', itemClass: 'Warstaff', craftTags: ['viewer'], tags: ['craft'], socketLimit: 0 });
  });

  it('retains empirical slot weights and complete trilingual crafting catalogs', () => {
    const meta = readData<CraftMetaPayload>('poe2-craft-meta.json');
    expect(meta.patchTarget).toBe('1.0.1');
    expect(Object.keys(meta.modWeights ?? {})).toHaveLength(1322);
    expect(Object.keys(meta.inferredModWeights ?? {})).toHaveLength(57);
    expect(meta.nonChanceableUniques?.length).toBeGreaterThanOrEqual(50);
    expect(meta.nonChanceableUniques).toContain('Against the Darkness');
    expect(meta.modWeights?.AddedColdDamage1).toBe(500);
    expect(Object.values(meta.modWeights ?? {}).some(weight => typeof weight === 'object')).toBe(true);
    expect(Object.keys(meta.familyWeights)).toHaveLength(62);
    for (const entries of [meta.currencies, meta.omens, meta.bones, meta.catalysts, meta.fluxes]) {
      expect(entries.length).toBeGreaterThan(0);
      expect(entries.every(entry => Boolean(entry.en && entry.zh && entry.zhTw))).toBe(true);
    }
    expect(registerCraftMeta(meta)).toBe(meta);
    expect(getCraftMetaForGame()).toBe(meta);
  });

  it('isolates PoE 1 and PoE 2 crafting datasets per game in memory', () => {
    const poe2Payload = readData<CompactItemModsPayload>('poe2-item-mods.json');
    registerItemMods(poe2Payload);
    expect(getItemModsForGame('poe1')).toEqual([]);
    expect(getEssencesForGame('poe1')).toEqual([]);
    expect(getCraftMetaForGame('poe1')).toBeNull();

    const syntheticPoe1Mods: CompactItemModsPayload = {
      game: 'poe1',
      schemaVersion: 1,
      source: 'test',
      generatedAt: '2026-12-26T00:00:00.000Z',
      counts: { item: 1 },
      mods: [
        {
          id: 'IncreasedLife1',
          p: 'item',
          t: 'P',
          g: 'IncreasedLife',
          lv: 1,
          s: ['+(10-19) to maximum Life'],
          sz: ['+(10-19) 最大生命'],
          tags: ['life'],
          w: { default: 1000 },
        },
      ],
      essences: [],
    };
    const syntheticPoe1Meta: CraftMetaPayload = {
      game: 'poe1',
      schemaVersion: 1,
      patchTarget: '3_30',
      source: 'test',
      generatedAt: '2026-12-26T00:00:00.000Z',
      defaultNormalWeight: 1000,
      familyWeights: {},
      currencies: [],
      omens: [],
      bones: [],
      catalysts: [],
      fluxes: [],
    };
    expect(registerItemMods(syntheticPoe1Mods)).toBe(1);
    expect(registerCraftMeta(syntheticPoe1Meta)).toBe(syntheticPoe1Meta);
    expect(getItemModsForGame('poe1')).toHaveLength(1);
    expect(getCraftMetaForGame('poe1')).toBe(syntheticPoe1Meta);
    // PoE 2 registry remains unaffected by PoE 1 registration.
    expect(getItemModsForGame('poe2')).toHaveLength(poe2Payload.mods.length);
  });
  it('ships current PoE 2 equipment mod pools and localized essences', () => {
    const payload = JSON.parse(
      fs.readFileSync(path.join(PUBLIC_DATA_DIR, 'poe2-item-mods.json'), 'utf8'),
    ) as CompactItemModsPayload;

    expect(payload.game).toBe('poe2');
    expect(payload.mods).toHaveLength(4075);
    expect(payload.counts.total).toBe(payload.mods.length);
    expect(payload.counts.item).toBe(2623);
    expect(payload.counts.alloy).toBe(51);
    expect(payload.essences).toHaveLength(84);

    const registered = registerItemMods(payload);
    expect(registered).toBe(payload.mods.length);
    expect(getItemModsForGame('poe2').length).toBe(payload.mods.length);
    expect(getEssencesForGame('poe2').length).toBe(payload.essences.length);

    // Every major pool present
    for (const pool of ['item', 'corrupted', 'desecrated', 'jewel', 'flask', 'charm'] as const) {
      expect(payload.counts[pool] ?? 0, `pool ${pool}`).toBeGreaterThan(20);
    }

    // Client descriptions and maintained templates fill gaps in the Trade2 cache.
    const zhHits = payload.mods.filter((m) => m.sz && m.sz.some((line, idx) => line !== m.s[idx])).length;
    expect(zhHits / payload.mods.length).toBe(1);

    // Spot-check lookups & tag filtering
    const str8 = getItemModById('Strength8');
    expect(str8).toBeDefined();
    expect(str8?.t).toBe('S');
    expect(str8?.sz?.[0]).toContain('力量');

    const ringPrefixes = filterItemMods({ pool: 'item', type: 'P', weightTags: ['ring'], maxLevel: 82 });
    expect(ringPrefixes.length).toBeGreaterThan(30);
    expect(ringPrefixes.every((m) => m.t === 'P' && m.lv <= 82 && (m.w.ring ?? 0) > 0)).toBe(true);

    // Verified 1.0 Verisium Alloy base eligibility (46 active Alloy mods + 5 unreferenced zero-weight rows)
    const activeAlloys = payload.mods.filter((m) => m.p === 'alloy' && Object.keys(m.w).length > 0);
    expect(activeAlloys).toHaveLength(46);
    const ringWard = getItemModById('AlloyMaximumRunicWard1')!;
    expect(evaluateModSpawnTag(ringWard, ['ring', 'default']).canSpawn).toBe(true);
    expect(evaluateModSpawnTag(ringWard, ['armour', 'body_armour', 'ring', 'default']).canSpawn).toBe(false);
    const wandSpell = getItemModById('AlloySpellLevelManaHybrid1')!;
    expect(evaluateModSpawnTag(wandSpell, ['wand', 'onehand', 'default']).canSpawn).toBe(true);
    expect(evaluateModSpawnTag(wandSpell, ['focus', 'armour', 'default']).canSpawn).toBe(false);
    const weaponAug = getItemModById('AlloyEffectOfSocketedAugments1')!;
    expect(evaluateModSpawnTag(weaponAug, ['wand', 'onehand', 'default']).canSpawn).toBe(true);
    expect(evaluateModSpawnTag(weaponAug, ['bow', 'weapon', 'default']).canSpawn).toBe(true);
    expect(evaluateModSpawnTag(weaponAug, ['claw', 'weapon', 'default']).canSpawn).toBe(false);
  });
});

import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { EquipmentSlotId, GameId, Item } from '@webpob/core';
import { createEmptyBuild, registerBaseItems, registerGemsData } from '@webpob/data';
import { buildItemViaCanonicalPipeline } from './canonicalItemBuilder.js';
import { parseItemText } from './itemParser.js';
import { buildToPobXml, xmlToBuild } from './pobCode.js';

const games = ['poe1', 'poe2'] as const;
beforeAll(() => {
  for (const game of games) {
    const data = (kind: string) => JSON.parse(readFileSync(new URL(
      '../../../apps/web/public/data/' + game + '-' + kind + '.json', import.meta.url,
    ), 'utf8'));
    registerBaseItems(data('bases'));
    registerGemsData(game, data('gems'));
  }
});

function empty(game: GameId) {
  const build = createEmptyBuild(game);
  build.skills = [];
  build.mainSkillGroupId = '';
  return build;
}

function roundTrip(game: GameId, item: Item, slot: EquipmentSlotId, customMods = '') {
  const build = empty(game);
  build.items[item.id] = item;
  build.equipped[slot] = item.id;
  build.config.customMods = customMods;
  const xml = buildToPobXml(build);
  const imported = xmlToBuild(xml);
  expect(imported.skills).toEqual([]);
  expect(imported.mainSkillGroupId).toBe('');
  const copy = imported.items[imported.equipped[slot]!]!;
  expect(copy.slotType).toBe(slot);
  return { xml, copy, imported };
}

const clients = [
  ['en', 'Ruby Ring', '+78 to maximum Life', '+42% to Fire Resistance', '+31 to maximum Mana'],
  ['zh-CN', '红玉戒指', '+78 最大生命', '+42% 火焰抗性', '+31 最大魔力'],
  ['zh-TW', '紅玉戒指', '+78 最大生命', '+42% 火焰抗性', '+31 最大魔力'],
] as const;

describe.each(games)('%s XML projection', game => {
  it.each(clients)('keeps %s item and custom modifiers separate', (_, base, life, fire) => {
    const item = parseItemText(['Rarity: RARE', 'Test Ring', base, '--------', life, fire].join('\n'), 'ring', game)!;
    const { xml, copy, imported } = roundTrip(game, item, 'Ring 1', life);
    expect(xml).toContain('name="customMods" string="+78 to maximum Life"');
    expect(imported.config.customMods).toBe('+78 to maximum Life');
    for (const ring of [item, copy]) {
      expect(ring.baseName).toBe('Ruby Ring');
      expect(ring.modLines?.map(mod => mod.line)).toEqual(['+78 to maximum Life', '+42% to Fire Resistance']);
    }
  });

  it.each(clients)('retains ordered %s glove provenance and duplicate rolls', (_, _base, life, fire, mana) => {
    const gloves = buildItemViaCanonicalPipeline({
      game, id: 'gloves', name: 'Test Gloves', baseName: game === 'poe1' ? 'Wool Gloves' : 'Gold Gloves',
      rarity: 'RARE', quality: 0, slotType: 'Gloves', fracturedMods: [life], explicitMods: [life],
      ...(game === 'poe1' ? { craftedMods: [fire] } : { runeMods: [fire], desecratedMods: [mana] }),
    });
    const { xml, copy } = roundTrip(game, gloves, 'Gloves');
    expect(xml).toContain('{fractured}+78 to maximum Life');
    expect(xml).toContain((game === 'poe1' ? '{crafted}' : '{rune}') + '+42% to Fire Resistance');
    if (game === 'poe2') expect(xml).toContain('{desecrated}+31 to maximum Mana');
    expect(copy.modLines).toEqual(gloves.modLines);
    const rolls = copy.modLines!.filter(mod => mod.line === '+78 to maximum Life');
    expect(rolls.map(mod => !!mod.fractured)).toEqual([true, false]);
  });

  it.each(['en', 'zh-CN', 'zh-TW'] as const)('keeps both %s wand grants without inventing a socket group', locale => {
    const names = game === 'poe2' ? ['Elemental Discharge', 'Crater'] : ['Arc', 'Fireball'];
    const cn = game === 'poe2' ? ['元素解放', '陨坑'] : ['电弧', '火球'];
    const tw = game === 'poe2' ? ['元素解放', '隕石坑'] : ['電弧', '火球'];
    const implicitMods = names.map((name, i) => locale === 'en' ? 'Grants Skill: Level ' + (12 + i) + ' ' + name
      : locale === 'zh-CN' ? '获得技能：等级 ' + (12 + i) + ' ' + cn[i] : '獲得技能：等級 ' + (12 + i) + ' ' + tw[i]);
    const wand = buildItemViaCanonicalPipeline({
      game, id: 'wand', name: 'Test Wand', baseName: game === 'poe1' ? 'Driftwood Wand' : 'Bone Wand',
      rarity: 'RARE', quality: 0, slotType: 'Weapon 1', implicitMods,
    });
    const { copy } = roundTrip(game, wand, 'Weapon 1');
    expect(wand.grantedSkills).toMatchObject(names.map((name, i) => ({ name, level: 12 + i })));
    if (game === 'poe2') expect(wand.grantedSkills?.map(grant => grant.skillId)).toEqual([
      'TriggeredElementalDischargeOnConsumeIgnitePlayer', 'TriggeredCraterFromEnduranceChargePlayer',
    ]);
    expect(copy.grantedSkills).toEqual(wand.grantedSkills);
    expect(copy.modLines).toEqual(wand.modLines);
  });

  it.each(['Arm', 'Leg', 'Arm 1', 'Arm 2', 'Leg 1', 'Leg 2'] as const)('keeps the active %s slot across shared IDs', slot => {
    const build = empty(game);
    const arm = slot.startsWith('Arm');
    const baseName = game === 'poe1' ? 'Test Limb' : arm ? 'Decrepifying Arm' : 'Calm Leg';
    const limb = parseItemText('Rarity: NORMAL\n' + baseName + '\nImplicits: 1\n+30 to maximum Life', 'limb', game)!;
    if (game === 'poe2') expect(limb.slotType).toBe(arm ? 'Arm' : 'Leg');
    limb.slotType = slot;
    build.items[limb.id] = limb;
    build.equipped[slot] = limb.id;
    const other = (arm ? 'Arm' : 'Leg') + (slot.endsWith('2') ? ' 1' : ' 2');
    const alternate = { id: '2', title: 'Other', equipped: { [other]: limb.id } };
    build.itemSets = [alternate, { id: '1', title: 'Active', equipped: build.equipped }, { ...alternate, id: '3' }];
    build.activeItemSetIndex = 1;
    const imported = xmlToBuild(buildToPobXml(build));
    const id = imported.equipped[slot]!;
    expect(imported.items[id]).toMatchObject({ slotType: slot, implicits: ['+30 to maximum Life'] });
    expect(imported.itemSets?.map(set => set.equipped)).toEqual([{ [other]: id }, { [slot]: id }, { [other]: id }]);
  });

  it('distinguishes empty sets and missing gem matches', () => {
    const xml = buildToPobXml(empty(game));
    const withSkills = (body: string) => xmlToBuild(xml.replace(/<Skills\b[\s\S]*?<\/Skills>/, body));
    for (const section of ['<Skills/>', '<Skills><SkillSet id="1"/></Skills>', '<Skills><Skill/></Skills>']) {
      expect(withSkills(section).skills).toEqual([]);
    }
    const skill = '<Skill><Gem nameSpec="Unknown Synthetic Gem"/></Skill>';
    expect(withSkills('<Skills>' + skill + '</Skills>').skills).toHaveLength(1);
    const multi = withSkills('<Skills activeSkillSet="2"><SkillSet id="1">' + skill + '</SkillSet><SkillSet id="2"/></Skills>');
    expect(multi.skills).toEqual([]);
    expect(multi.skillSets?.map(set => set.skills.length)).toEqual([1, 0]);
  });
});

it('retains tagged PoE 1 source text only while the desktop modifier is unchanged', () => {
  const build = empty('poe1');
  build.config.customMods = '{crafted}暴击几率提高 5%';
  const xml = buildToPobXml(build);
  expect(xml).toContain('name="customMods" string="5% increased Critical Strike Chance"');
  expect(xmlToBuild(xml).config.customMods).toBe(build.config.customMods);
  expect(xmlToBuild(xml.replace('5% increased Critical', '8% increased Critical')).config.customMods)
    .toBe('8% increased Critical Strike Chance');
});

it('exports known PoE 1 custom lines without flattening unknown blocks or comments', () => {
  const build = empty('poe1');
  build.config.customMods = '+78 最大生命\n# 自定义\n未知 [原文]  甲\n未知乙\nUnknown [custom]  text\n满暴击球时，\n你能施加一个额外诅咒\n+30 to Strength';
  expect(xmlToBuild(buildToPobXml(build)).config.customMods).toBe(
    '+78 to maximum Life\n# 自定义\n未知 [原文]  甲\n未知乙\nUnknown [custom]  text\nYou can apply an additional Curse while at maximum Power Charges\n+30 to Strength',
  );
});

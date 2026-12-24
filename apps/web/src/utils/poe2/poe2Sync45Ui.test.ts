import { readFileSync } from 'node:fs';
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Build, Item, Locale } from '@webpob/core';
import { calculateBuild } from '@webpob/calc';
import { buildToPobXml, formatItemToPobText, parseItemText, xmlToBuild } from '@webpob/codec';
import { createEmptyBuild, getBaseItemStats, hydrateCompactTree, instantiateUniqueItem, registerBaseItems, type CompactUniquesPayload } from '@webpob/data';
import { ItemsTab } from '../../components/ItemsTab';
import { ConfigTab } from '../../components/ConfigTab';
import { Poe2QuestFlagWarning } from '../../components/poe2/Poe2QuestFlagWarning';
import { analyzeConfigRelevance } from '../configRelevance';
import { detectParentItemSubSockets, ensureParentSocketsForSubSocket, listStashJewelsForSubSocket } from '../itemSubSockets';
import { candidateFitsSlot } from '../tradeCandidate';
import { getDisabledPoe2Flasks, hasPoe2LifeManaFlaskAnySlot, naturalPoe2FlaskSlot, resolvePoe2FlaskSlot } from './poe2FlaskSlots';
import { computePoe2PassivePoints } from './poe2PassivePoints';
import { addPoe2RuneToItem, getPoe2RuneSocketCapacity } from './poe2RuneEditor';
import { formatPoe2SkillDamageReadout } from './poe2SkillsUiModel';

const store = vi.hoisted(() => ({
  locale: 'en' as Locale,
  build: undefined as unknown as Build,
  calc: undefined as unknown as ReturnType<typeof calculateBuild>,
  updateConfig: vi.fn(),
  toggleFlaskActive: vi.fn(),
}));
vi.mock('../../store/useWebPobStore', () => ({ useWebPobStore: () => store }));

function item(baseName: string, slotType: Item['slotType'], fields: Partial<Item> = {}): Item {
  return { id: baseName, name: baseName, baseName, rarity: 'RARE', quality: 0, slotType, implicits: [], explicits: [], ...fields };
}

const locales = [
  {
    locale: 'en', life: 'Ultimate Life Flask', mana: 'Ultimate Mana Flask',
    mod: 'Life and Mana Flasks can be equipped in either slot',
    warning: 'Requires Waistgate to equip Life/Mana Flasks in either slot',
    notable: 'Craving Slaughter', glory: 'Used a Glory Skill in the past 20s', hint: 'Auto-enabled when main skill uses Glory',
    quest: 'This node is a quest flag node and may have special allocation requirements in game.', dps: 'DPS',
  },
  {
    locale: 'zh-CN', life: '生命药剂', mana: '魔力药剂',
    mod: '生命和魔力药剂可以装备在任一药剂栏位',
    warning: '需装备「腰际之门」才可跨槽装备生命/魔力药剂',
    notable: '杀戮之渴', glory: '过去 20 秒内使用过需要荣耀的技能', hint: '主技能消耗/获取荣耀',
    quest: '此节点为任务标记天赋，在游戏内可能具有特殊配置条件。', dps: '每秒伤害',
  },
  {
    locale: 'zh-TW', life: '生命藥劑', mana: '魔力藥劑',
    mod: '生命和魔力藥劑可以裝備在任一藥劑欄位',
    warning: '需裝備「腰際之門」才可跨欄位裝備生命/魔力藥劑',
    notable: '殺戮之渴', glory: '過去 20 秒內使用過需要榮耀的技能', hint: '主技能消耗/獲取榮耀',
    quest: '此節點為任務標記天賦，在遊戲內可能具有特殊配置條件。', dps: '每秒傷害',
  },
] as const;

describe('Waistgate flask permission', () => {
  it.each(locales)('routes both subtypes and flags invalid retained slots in $locale', ({ locale, life, mana, mod, warning }) => {
    const build = createEmptyBuild('poe2');
    const belt = item('Belt', 'Belt', { explicits: ['{variant:2}' + mod], variant: 1 });
    build.items[belt.id] = belt;
    build.equipped.Belt = belt.id;
    expect(hasPoe2LifeManaFlaskAnySlot(build)).toBe(false);
    belt.variant = 2;
    build.config.rawInputs = { ignoreItemDisablers: true };
    expect(hasPoe2LifeManaFlaskAnySlot({ ...build, game: 'poe1' })).toBe(false);
    for (const [base, natural, other] of [[life, 'Flask 1', 'Flask 2'], [mana, 'Flask 2', 'Flask 1']] as const) {
      const flask = item(base, 'Flask 1');
      build.items[flask.id] = flask;
      build.equipped = { Belt: belt.id };
      expect(naturalPoe2FlaskSlot(flask)).toBe(natural);
      expect(hasPoe2LifeManaFlaskAnySlot(build)).toBe(true);
      expect(resolvePoe2FlaskSlot(build, natural, 'Belt')).toBe(natural);
      expect(resolvePoe2FlaskSlot(build, natural, other)).toBe(other);
      expect(candidateFitsSlot(flask, undefined, other, 'poe2', false, build)).toBe(true);
      build.equipped[natural] = flask.id;
      expect(resolvePoe2FlaskSlot(build, natural, 'Belt')).toBe(other);
      expect(resolvePoe2FlaskSlot(build, natural, natural)).toBe(natural);
      const second = { ...flask, id: flask.id + '-second' };
      build.items[second.id] = second;
      build.equipped[other] = second.id;
      expect(resolvePoe2FlaskSlot(build, natural, 'Belt')).toBe(natural);
      expect(getDisabledPoe2Flasks(build, locale)).toEqual({});
      delete build.equipped.Belt;
      expect(hasPoe2LifeManaFlaskAnySlot(build)).toBe(false);
      expect(resolvePoe2FlaskSlot(build, natural, other)).toBe(natural);
      expect(candidateFitsSlot(flask, undefined, other, 'poe2', false, build)).toBe(false);
      expect(getDisabledPoe2Flasks(build, locale)).toEqual({ [other]: warning });
      build.activeFlaskSlots = { [natural]: true, [other]: true };
      Object.assign(store, { build, locale, calc: calculateBuild(build) });
      const html = renderToStaticMarkup(createElement(ItemsTab));
      expect(html).toContain(warning);
      expect(html).toContain('data-testid="equipment-slot-disabled-' + other + '"');
      expect(html).toContain('data-testid="paperdoll-flask-toggle-' + natural + '"');
      expect(html).not.toContain('data-testid="paperdoll-flask-toggle-' + other + '"');
    }
  });
});

describe('Bejewelled swords', () => {
  beforeAll(() => {
    registerBaseItems(JSON.parse(readFileSync(new URL('../../../public/data/poe2-bases.json', import.meta.url), 'utf8')));
  });

  it.each([
    ['Twilight Longsword', 'Weapon 1'],
    ['Montante (Bejewelled)', 'Weapon 1 Swap'],
    ['Ornate Longsword', 'Weapon 1 Set 3'],
    ['Primordial Blade', 'Weapon 1'],
  ] as const)('exposes one independent jewel and one rune on %s', (name, slot) => {
    const build = createEmptyBuild('poe2');
    const base = item(name, slot);
    expect(detectParentItemSubSockets(slot, base, build).map(s => s.slotKey)).toEqual([slot + ' Jewel Socket 1']);
    expect(getPoe2RuneSocketCapacity(slot, base)).toEqual({ currentSockets: 1, maxSockets: 1 });
    const withJewel = ensureParentSocketsForSubSocket(base, 'jewel', 1, 'poe2');
    expect(withJewel).toMatchObject({ socketCount: 1, jewelSocketCount: 1 });
    expect(formatItemToPobText(withJewel, 'poe2')).toContain('Sockets: S J');
    const withRune = addPoe2RuneToItem(withJewel, slot, 'Desert Rune');
    expect(withRune).toMatchObject({ socketCount: 1, jewelSocketCount: 1, sockets: 'S' });
    expect(addPoe2RuneToItem(withRune, slot, 'Desert Rune')).toBe(withRune);
    expect(detectParentItemSubSockets(slot, withRune, build)).toHaveLength(1);
  });

  it.each(['Sockets: S S', 'Implicits: 1\nHas 2 Augment Sockets'])('keeps %s free of jewel sockets during rune edits', override => {
    const build = createEmptyBuild('poe2');
    const sword = parseItemText('Rarity: NORMAL\nTwilight Longsword\n' + override, 'blade', 'poe2')!;
    for (const parent of [sword, addPoe2RuneToItem(sword, 'Weapon 1', 'Desert Rune')]) {
      expect(parent.socketCount).toBe(2);
      expect(parent.jewelSocketCount).toBeUndefined();
      expect(getPoe2RuneSocketCapacity('Weapon 1', parent)).toEqual({ currentSockets: 2, maxSockets: 2 });
      expect(detectParentItemSubSockets('Weapon 1', parent, build)).toEqual([]);
      expect(formatItemToPobText(parent, 'poe2')).not.toMatch(/^Sockets: .*J/m);
    }
    Object.assign(build.equipped, { 'Weapon 1': sword.id, 'Weapon 1 Jewel Socket 1': 'ruby' });
    expect(detectParentItemSubSockets('Weapon 1', sword, build)).toEqual([]);
  });

  it('honors active socket overrides, including zero augments and zero jewels', () => {
    const build = createEmptyBuild('poe2');
    const sword = item('Twilight Longsword', 'Weapon 1', { variant: 1, explicits: ['{variant:2}Has 2 Augment Sockets'] });
    const detect = (parent: Item) => detectParentItemSubSockets('Weapon 1', parent, build);
    expect(detect(sword)).toHaveLength(1);
    expect(detect({ ...sword, variant: 2 })).toHaveLength(0);
    expect(detect({ ...sword, jewelSocketCount: 0 })).toHaveLength(0);
    const destroyed = { ...sword, explicits: ['Destroys all Augment Sockets on this item to create a Jewel Socket'] };
    expect(detect(destroyed)).toHaveLength(1);
    expect(getPoe2RuneSocketCapacity('Weapon 1', destroyed)).toEqual({ currentSockets: 0, maxSockets: 0 });
    const parent = ensureParentSocketsForSubSocket(destroyed, 'jewel', 1, 'poe2');
    expect(formatItemToPobText(parent, 'poe2')).toContain('Sockets: J');
  });

  it("keeps Oro's Sacrifice and its Ruby attached through XML with the empty augment socket", () => {
    const catalog: CompactUniquesPayload = JSON.parse(readFileSync(new URL('../../../public/data/poe2-uniques.json', import.meta.url), 'utf8'));
    const fresh = instantiateUniqueItem('poe2', catalog.uniques.find(u => u.en === "Oro's Sacrifice")!);
    expect(fresh.socketCount).toBeUndefined();
    expect(fresh.sockets).toBeUndefined();
    const sword = ensureParentSocketsForSubSocket(fresh, 'jewel', 1, 'poe2');
    const ruby = item('Ruby', 'Any');
    const build = createEmptyBuild('poe2');
    build.items = { [sword.id]: sword, [ruby.id]: ruby };
    Object.assign(build.equipped, { 'Weapon 1': sword.id, 'Weapon 1 Jewel Socket 1': ruby.id });
    const xml = buildToPobXml(build);
    expect(xml).toContain('Sockets: S J');
    expect(xml).toContain('Base Type Id: ' + getBaseItemStats('Twilight Longsword', 0, 'poe2')!.baseTypeId);
    const saved = xmlToBuild(xml);
    const parent = saved.items[saved.equipped['Weapon 1']!]!;
    expect(parent).toMatchObject({ socketCount: 1, jewelSocketCount: 1 });
    expect(detectParentItemSubSockets('Weapon 1', parent, saved)[0]?.equippedItem?.baseName).toBe('Ruby');
  });

  it("preserves Ruby stats across XML import for headerless and J-header Cadigan's Epiphany gloves", () => {
    for (const socketLine of ['', 'Sockets: J\n']) {
      const build = createEmptyBuild('poe2');
      const baseStr = calculateBuild(build).defence.str;
      const gloves = parseItemText(
        `Rarity: NORMAL\nAdorned Gloves\n${socketLine}Implicits: 1\n{rune}Destroys all Augment Sockets on the item to create a Jewel Socket`,
        'gloves',
        'poe2',
      )!;
      const ruby = item('Ruby', 'Any', { explicits: ['+10 to Strength'] });
      build.items = { [gloves.id]: gloves, [ruby.id]: ruby };
      Object.assign(build.equipped, { Gloves: gloves.id, 'Gloves Jewel Socket 1': ruby.id });
      const xml = buildToPobXml(build);
      const headerlessXml = socketLine ? xml : xml.replace(/^Sockets: J\r?\n/m, '');
      const imported = xmlToBuild(headerlessXml);
      const importedGloves = imported.items[imported.equipped.Gloves!]!;
      expect(detectParentItemSubSockets('Gloves', importedGloves, imported)[0]?.equippedItem?.baseName).toBe('Ruby');
      expect(calculateBuild(imported).defence.str).toBe(baseStr + 10);
    }
  });

  it('distinguishes Montante variants and recognizes an S J import without catalog metadata', () => {
    const build = createEmptyBuild('poe2');
    const plain = item('Montante', 'Weapon 1');
    const detect = (parent: Item) => detectParentItemSubSockets('Weapon 1', parent, build);
    expect(detect(plain)).toHaveLength(0);
    expect(detect({ ...plain, baseTypeId: getBaseItemStats('Montante (Bejewelled)', 0, 'poe2')!.baseTypeId })).toHaveLength(1);
    expect(detect({ ...plain, implicits: ['Bejewelled'] })).toHaveLength(1);
    const parsed = parseItemText('Rarity: RARE\nTest Blade\nSynthetic Sword\nSockets: S J\nImplicits: 0', 'blade', 'poe2')!;
    expect(parsed).toMatchObject({ socketCount: 1, jewelSocketCount: 1, sockets: 'S' });
    expect(detect(parsed)).toHaveLength(1);
    expect(getPoe2RuneSocketCapacity('Weapon 1', parsed).maxSockets).toBe(1);
    const edited = addPoe2RuneToItem(parsed, 'Weapon 1', 'Desert Rune');
    expect(edited.rawText).toContain('Sockets: S J');
    expect(formatItemToPobText(edited, 'poe2')).toContain('Sockets: S J');
    expect(ensureParentSocketsForSubSocket({ ...plain, sockets: 'S', socketCount: 1 }, 'jewel', 1))
      .toMatchObject({ socketCount: 1, jewelSocketCount: 1, sockets: 'S' });
    build.items = { ruby: item('Ruby', 'Any'), blade: parsed };
    expect(listStashJewelsForSubSocket(build, 'jewel')).toEqual([build.items.ruby]);
  });
});

function gloryInput(node: ReactNode): Record<string, unknown> | undefined {
  if (Array.isArray(node)) return node.map(gloryInput).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return node.props['data-testid'] === 'poe2-used-glory-skill' ? node.props : gloryInput(node.props.children as ReactNode);
}

describe('Glory skill condition', () => {
  const key = 'conditionUsedGlorySkillInPast20Sec';
  it('is PoE 2 only, relevant for a Glory requirement and retained when forced', () => {
    expect(analyzeConfigRelevance(createEmptyBuild('poe1')).byId[key]).toBeUndefined();
    const build = createEmptyBuild('poe2');
    expect(analyzeConfigRelevance(build).byId[key]?.visible).toBe(false);
    build.config.customMods = 'Used a Skill that Requires Glory in the past 20 seconds';
    expect(analyzeConfigRelevance(build).byId[key]).toMatchObject({ visible: true, isCustomized: false });
    build.config.customMods = '';
    build.config[key] = true;
    expect(analyzeConfigRelevance(build).byId[key]).toMatchObject({ visible: true, isCustomized: true });
  });

  it.each(locales)('renders the localized control and clears stale imported values in $locale', ({ locale, notable, glory, hint }) => {
    const build = createEmptyBuild('poe2');
    build.config.customMods = notable;
    expect(analyzeConfigRelevance(build, null, { searchQuery: 'rage' }).byId[key]?.visible).toBe(true);
    build.config.rawInputs = { [key]: true, bannerPlanted: true };
    expect(analyzeConfigRelevance(build).byId[key]?.isCustomized).toBe(true);
    Object.assign(store, { build, locale, calc: calculateBuild(build) });
    let rendered: ReactNode;
    function Probe() { rendered = ConfigTab(); return rendered; }
    const html = renderToStaticMarkup(createElement(Probe));
    expect(html).toContain(glory);
    expect(html).toContain(hint);
    const input = gloryInput(rendered)!;
    expect(input.checked).toBe(true);
    (input.onChange as (event: { target: { checked: boolean } }) => void)({ target: { checked: false } });
    expect(store.updateConfig).toHaveBeenLastCalledWith({ [key]: false, rawInputs: { bannerPlanted: true } });
  });
});

describe('Quest flag tooltips and Infernal Step damage', () => {
  const tree = hydrateCompactTree(JSON.parse(readFileSync(new URL('../../../public/data/poe2-tree-1_0.json', import.meta.url), 'utf8')));
  it.each([13254, 30100, 34567, 38813, 60251])('charges an Ascendancy point for %i even when quest flagged', id => {
    const build = createEmptyBuild('poe2');
    const node = { ...tree.nodes[id]!, isQuestFlagNode: true };
    build.ascendancyId = node.ascendancyId!;
    build.tree.allocatedNodeIds = [id];
    expect(computePoe2PassivePoints(build, { ...tree, nodes: { ...tree.nodes, [id]: node } }))
      .toMatchObject({ ascendancyUsed: 1, normalUsed: 0 });
  });

  it.each(locales)('wraps quest warnings and labels positive Infernal Step DPS in $locale', ({ locale, quest, dps }) => {
    const node = { ...tree.nodes[13254]!, isQuestFlagNode: true };
    const html = renderToStaticMarkup(createElement(Poe2QuestFlagWarning, { game: 'poe2', node, locale }));
    expect(html).toContain('data-testid="poe2-quest-flag-warning"');
    expect(html).toContain(quest);
    expect(html).toContain('max-w-full');
    expect(html).toContain('[overflow-wrap:anywhere]');
    expect(renderToStaticMarkup(createElement(Poe2QuestFlagWarning, { game: 'poe1', node, locale }))).toBe('');
    expect(renderToStaticMarkup(createElement(Poe2QuestFlagWarning, { game: 'poe2', node: { ...node, isQuestFlagNode: false }, locale }))).toBe('');
    expect(formatPoe2SkillDamageReadout(1234, false, locale)).toEqual({ label: dps, value: '1,234', hasValue: true });
  });
});

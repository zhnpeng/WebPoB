import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  classifyPoe2GemClasses,
  enrichGemsFileFromUpstream,
  extractSkillDescriptionsFromLua,
  extractSkillIconsFromLua,
  hasAffirmativeTalismanRequirement,
  indexLocalizedGemDescriptions,
  simplifyGemDescription,
  sanitizeChineseGemDescription,
  stripGemDescriptionMarkup,
} from './enrichGemArchetypes.js';

describe('enrichGemArchetypes upstream extraction & classification guards', () => {
  it.each(['zh-CN', 'zh-TW'] as const)('repairs malformed official description markup in %s', locale => {
    expect(sanitizeChineseGemDescription('[BloodLoss|失血影響。', locale)).toBe('失血影響。');
    expect(sanitizeChineseGemDescription('Projectiles|投射物擊中敵人。', locale)).toBe('投射物擊中敵人。');
    expect(sanitizeChineseGemDescription('召唤物的[Minions]技能', locale)).toBe(locale === 'zh-CN' ? '召唤物的召唤技能' : '召唤物的召喚技能');
    expect(sanitizeChineseGemDescription('强化[Minions]。].', locale)).toBe(locale === 'zh-CN' ? '强化召唤生物。' : '强化召喚物。');
    expect(sanitizeChineseGemDescription('[Fire|火焰]傷害！] [失血', locale)).toBe('火焰傷害！ 失血');
  });

  it.each(['zh-CN', 'zh-TW'] as const)('rejects untranslated and residual malformed descriptions in %s', locale => {
    for (const raw of ['Untranslated description', '造成 Fire 傷害', '召喚[UnknownKeyword]技能', '失血|傷害', '傷害<broken', '傷害>']) {
      expect(sanitizeChineseGemDescription(raw, locale), raw).toBeUndefined();
    }
  });

  it('strips link and rich-text markup and normalizes multiline descriptions', () => {
    expect(stripGemDescriptionMarkup(' [Gain|獲得] [Fire|火焰]\r\n <italic>{[狂怒]}  <b>[Rage]</b> '))
      .toBe('獲得 火焰 狂怒 Rage');
    expect(stripGemDescriptionMarkup('')).toBe('');
  });

  it('converts description prose and PoE terminology beyond the shared stat vocabulary', () => {
    expect(simplifyGemDescription('復仇、迴響、投擲、附近牆壁、滿生命、遠距離、靜止、技能類型、冰冷、機率、串連'))
      .toBe('复仇、回响、投掷、附近墙壁、满生命、远距离、静止、技能类型、冰霜、几率、连接');
  });

  it('extracts escaped descriptions and required levels only within each skill and levels block', () => {
    const lua = [
      'skills["Missing"] = {', '\tname = "Missing",', '}',
      'skills["Active"] = {', '\tname = "A \\"quoted\\" name",',
      '\tdescription = "Deal \\"fire\\" damage.\\n[Gain|Gain] Rage.",',
      '\tqualityStats = {', '\t\t[1] = { levelRequirement = 999 },', '\t},',
      '\tlevels = {', '\t\t[0] = { levelRequirement = 999 },',
      '\t\t[1] = { levelRequirement = 0, cost = { Mana = 1 } },',
      '\t\t[20] = { levelRequirement = 90 },', '\t\t[40] = { levelRequirement = 100 },', '\t},', '}',
      'skills["Awakened"] = {', '\tsupport = true,', '\tlevels = {',
      '\t\t[1] = { levelRequirement = 72 },', '\t\t[5] = { levelRequirement = 80 },', '\t},', '}',
      'skills["Support"] = {', '\tsupport = true,', '\tlevels = {',
      '\t\t[1] = { levelRequirement = 0 },', '\t},', '}',
      'skills["Sparse"] = {', '\tlevels = {', '\t\t[3] = { levelRequirement = 12 },',
      '\t\t[18] = { levelRequirement = 70 },', '\t\t[21] = { levelRequirement = 90 },', '\t},', '}',
      'skills["Invalid"] = {', '\tlevels = {', '\t\t[1] = { levelRequirement = -1 },', '\t},', '}',
    ].join('\n');
    const skills = extractSkillDescriptionsFromLua(lua);
    expect(skills.get('Missing')).toEqual({ name: 'Missing', cat: 'active' });
    expect(skills.get('Active')).toEqual({ name: 'A "quoted" name', cat: 'active', desc: 'Deal "fire" damage. Gain Rage.', reqLv: [0, 90] });
    expect(skills.get('Awakened')?.reqLv).toEqual([72, 80]);
    expect(skills.get('Support')?.reqLv).toEqual([0, 0]);
    expect(skills.get('Sparse')?.reqLv).toEqual([12, 70]);
    expect(skills.get('Invalid')?.reqLv).toBeUndefined();
  });

  it.each(['简体技能', '繁體技能'])('joins localized rows by identity, rejects English and ambiguous names: %s', (name) => {
    const english = [
      { _index: 0, Id: 'first', GrantedEffect: 'FirstPlayer', DisplayedName: 'Same Name', Description: 'First effect.' },
      { _index: 1, Id: 'second', DisplayedName: 'Same Name', Description: 'Second effect.' },
      { _index: 2, Id: 'english', DisplayedName: 'English' },
      { _index: 3, Id: 'wrong', DisplayedName: 'Wrong' },
      { _index: 4, DisplayedName: 'Index Only' },
    ];
    const localized = [
      { _index: 1, Id: 'second', Description: '[Fire|火焰]傷害' },
      { _index: 0, Id: 'first', DisplayedName: name, Description: '[Gain|獲得] [Rage|狂怒]' },
      { _index: 2, Id: 'english', Description: 'Untranslated description' },
      { _index: 3, Id: 'unrelated', Description: '錯誤技能' },
      { _index: 4, Description: '索引匹配' },
    ];
    const index = indexLocalizedGemDescriptions(english, localized, 'active');
    expect(index.byId.get('firstplayer')).toBe('獲得 狂怒');
    expect(index.byName.get(name)).toBe('獲得 狂怒');
    expect(index.byName.get('same name')).toBeNull();
    expect(index.byNameAndDescription.get('same name:Second effect.')).toBe('火焰傷害');
    expect(index.byId.has('english')).toBe(false);
    expect(index.byId.has('wrong')).toBe(false);
    expect(index.byName.get('index only')).toBe('索引匹配');
  });

  it('disambiguates retired active skills by identity plus exact upstream English description', () => {
    const index = indexLocalizedGemDescriptions([
      { Id: 'old', GrantedEffect: 'SamePlayer', Description: 'Old effect.' },
      { Id: 'current', GrantedEffect: 'SamePlayer', Description: 'Current effect.' },
    ], [
      { Id: 'old', Description: '舊技能' }, { Id: 'current', Description: '新技能' },
    ], 'active');
    expect(index.byId.get('sameplayer')).toBeNull();
    expect(index.byIdAndDescription.get('sameplayer:Current effect.')).toBe('新技能');
  });

  it('scans every Lua file, prioritizes effect IDs, preserves fields and falls back from official TW supports to CN', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gem-enrichment-'));
    try {
      fs.mkdirSync(path.join(directory, 'src/Data/Skills'), { recursive: true });
      fs.writeFileSync(path.join(directory, 'src/Data/Gems.lua'), 'return { ["GemVariant"] = { name = "Shared", grantedEffectId = "CorrectEffect", tags = { support = true } } }');
      fs.writeFileSync(path.join(directory, 'src/Data/Skills/glove.lua'), [
        'skills["WrongEffect"] = {', '\tname = "Shared",', '\tsupport = true,', '\tdescription = "Wrong skill.",', '}',
        'skills["CorrectEffect"] = {', '\tname = "Shared",', '\tsupport = true,', '\tdescription = "Supports [Fire|Fire] skills.",',
        '\tlevels = {', '\t\t[1] = { levelRequirement = 8 },', '\t},', '}',
      ].join('\n'));
      fs.writeFileSync(path.join(directory, 'GemEffects.json'), JSON.stringify([
        { _index: 0, Id: 'CorrectEffect', SupportName: 'Shared', SupportText: 'Supports Fire skills.' },
      ]));
      fs.writeFileSync(path.join(directory, 'GemEffects.Traditional Chinese.json'), JSON.stringify([
        { _index: 0, Id: 'CorrectEffect', SupportText: '輔助技能，[Gain|獲得]冰冷傷害。機率串連閃電。' },
      ]));
      const gem = { id: 'poe2_unknown', en: 'Shared', cat: 'support', color: 'blue', tags: [], altIds: ['GemVariant'], cls: ['Witch'], attr: [1, 2, 3], ls: { 1: { st: ['Retained'] } } };
      const gemsJsonPath = path.join(directory, 'gems.json');
      fs.writeFileSync(gemsJsonPath, JSON.stringify({ game: 'poe2', count: 1, gems: [gem] }));
      enrichGemsFileFromUpstream({ game: 'poe2', gemsJsonPath, upstreamPobDir: directory, decodedTwDir: directory });
      const enriched = JSON.parse(fs.readFileSync(gemsJsonPath, 'utf8')).gems[0];
      expect(enriched).toMatchObject(gem);
      expect(enriched.desc).toBe('Supports Fire skills.');
      expect(enriched.reqLv).toEqual([8, 8]);
      expect(enriched.descZhTw).toBe('輔助技能，獲得冰冷傷害。機率串連閃電。');
      expect(enriched.descZh).toBe('辅助技能，获得冰霜伤害。几率连接闪电。');
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('scopes SkillIcons extraction to each skills[...] block so iconless entries never steal the next skill icon', () => {
    const sampleLua = [
      'skills["IconlessFirstSkillPlayer"] = {',
      '\tname = "Iconless First",',
      '\tcastTime = 1.0,',
      '\tlevels = {',
      '\t\t[1] = { levelRequirement = 0 },',
      '\t},',
      '}',
      'skills["DemonFormPlayer"] = {',
      '\tname = "Demon Form",',
      '\ticon = "Art/2DArt/SkillIcons/WitchDemonForm.dds",',
      '\tlevels = {',
      '\t\t[1] = { levelRequirement = 0 },',
      '\t},',
      '}',
      'skills["EmptyIconPlayer"] = {',
      '\tname = "Empty Icon",',
      '\ticon = "",',
      '}',
      'skills["UnboundAvatarPlayer"] = {',
      '\tname = "Unbound Avatar",',
      '\ticon = "Art/2DArt/SkillIcons/MonkInvokerUnboundAvatar.dds",',
      '}',
    ].join('\n');

    const icons = extractSkillIconsFromLua(sampleLua);
    expect(icons.get('IconlessFirstSkillPlayer')).toBeUndefined();
    expect(icons.get('EmptyIconPlayer')).toBeUndefined();
    expect(icons.get('DemonFormPlayer')).toBe('WitchDemonForm.dds');
    expect(icons.get('UnboundAvatarPlayer')).toBe('MonkInvokerUnboundAvatar.dds');
  });

  it('matches affirmative Talisman weapon requirements while rejecting negated non-Talisman requirements', () => {
    expect(hasAffirmativeTalismanRequirement('Talisman')).toBe(true);
    expect(hasAffirmativeTalismanRequirement('Spear, Talisman')).toBe(true);
    expect(hasAffirmativeTalismanRequirement('Any non-Talisman Martial Weapon')).toBe(false);
    expect(hasAffirmativeTalismanRequirement('Any non-Talisman Melee Martial Weapon')).toBe(false);
  });

  it('keeps Tier-0 unattributed white weapon procs unclassified unless explicitly identified by class icon', () => {
    expect(
      classifyPoe2GemClasses({
        game: 'poe2',
        en: 'Crushing Fear',
        cat: 'active',
        color: 'white',
        tags: ['attack', 'melee'],
        wreq: 'Quarterstaff',
      }),
    ).toEqual([]);
    expect(
      classifyPoe2GemClasses({
        game: 'poe2',
        en: 'Hollow Resonance',
        cat: 'active',
        color: 'white',
        tags: ['attack'],
        wreq: 'Any non-Talisman Melee Martial Weapon',
      }),
    ).toEqual([]);
    expect(
      classifyPoe2GemClasses({
        game: 'poe2',
        en: 'Unbound Avatar',
        cat: 'active',
        color: 'white',
        tags: ['buff'],
        iconFile: 'MonkInvokerUnboundAvatar.dds',
      }),
    ).toEqual(['Monk']);
  });
});

describe('PoE 2 1.0 Duelist and Shadow enrichment', () => {
  it.each([
    ['Sword', [], ['Duelist']], ['', ['sword'], ['Duelist']],
    ['Dagger', [], ['Shadow']], ['Trap', [], ['Shadow']], ['', ['trap'], ['Shadow']],
  ] as Array<[string, string[], string[]]>)('routes weapon %s tags %j', (wreq, tags, expected) => {
    expect(classifyPoe2GemClasses({ game: 'poe2', en: 'Synthetic Skill', cat: 'active', color: 'green', wreq, tags })).toEqual(expected);
  });

  it.each([
    [[50, 50, 0], ['Duelist', 'Mercenary']], [[0, 50, 50], ['Monk', 'Shadow']],
  ] as Array<[[number, number, number], string[]]>)('routes mixed attributes %j', (attr, expected) => {
    expect(classifyPoe2GemClasses({ game: 'poe2', en: 'Synthetic Skill', cat: 'active', color: 'green', attr, tags: [] })).toEqual(expected);
  });

  it.each([
    ['red', ['Duelist']], ['green', ['Duelist', 'Shadow']], ['blue', ['Shadow']],
  ] as const)('assigns %s supports to new classes', (color, expected) => {
    const classes = classifyPoe2GemClasses({ game: 'poe2', en: 'Synthetic Support', cat: 'support', color, tags: [] });
    for (const id of expected) expect(classes).toContain(id);
  });
});

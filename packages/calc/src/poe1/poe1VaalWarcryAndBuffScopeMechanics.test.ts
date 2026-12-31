// Originally wave10Worker2Poe1Masks.test.ts.
import { describe, expect, it } from 'vitest';
import { KeywordFlag, ModFlag, type GemDefinition, type PassiveNode } from '@webpob/core';
import { createEmptyBuild, getGemsForGame, setRegisteredGems } from '@webpob/data';
import { applyPreStatAscendancyMechanics } from '../ascendancyMods.js';
import { calculateBuild } from '../engine.js';
import { ModDB } from '../modDb.js';
import { parseModLines } from '../modParser.js';
import { evaluatePersistentBuffAndStanceSkills, resolveWarcryBuffTiming } from '../multiPartAndMetaRuntime.js';

function def(id: string, name: string, extra: Partial<GemDefinition> = {}): GemDefinition {
  return { id, name: { en: name, zh: name }, game: 'poe1', category: 'active', color: 'blue',
    tags: ['spell'], modFlags: ModFlag.Spell, keywordFlags: KeywordFlag.Spell, stats: [], ...extra };
}
const gem = (gemId: string, level = 20, quality = 0) => ({ gemId, instanceId: gemId, level, quality, enabled: true });

// Isolated mechanism regressions; the coordinator owns the matching upstream golden fixtures.
describe('Wave 10 Worker 2 — PoE 1 masked mechanics', () => {
  it.each([false, true])('Light of Divinity only grants enemy damage taken for ascendancy=%s', (ascendancy) => {
    const node: PassiveNode = { id: 1, name: { en: 'Light of Divinity', zh: '圣光' },
      kind: 'notable', x: 0, y: 0, adjacent: [], stats: [],
      ...(ascendancy ? { ascendancyId: 'Paladin' } : {}) };
    const db = new ModDB();
    applyPreStatAscendancyMechanics({ game: 'poe1', db, allocatedNodes: [node] });
    expect(db.sum('INC', 'ElementalDamageTaken')).toBe(ascendancy ? 25 : 0);
  });

  it('requires Soul Gain Prevention and a non-Vaal skill for the boot damage modifier', () => {
    const db = new ModDB();
    db.addMods(parseModLines(['55% increased Damage with Non-Vaal Skills during Soul Gain Prevention'], 'Synthetic Boots', { game: 'poe1' }));
    expect(db.sum('INC', 'Damage')).toBe(0);
    db.setCondition('SoulGainPrevention', true);
    expect(db.sum('INC', 'Damage')).toBe(55);
    db.setEvalContext({ ...db.getEvalContext(), skillTypes: { Vaal: true } });
    expect(db.sum('INC', 'Damage')).toBe(0);
  });

  it.each([60, 150])('Ivory Tower uses whole reserved-life groups and caps %s%% reservation at maximum Life', (reservation) => {
    const previous = getGemsForGame('poe1');
    try {
      const aura = def('synthetic_aura', 'Synthetic Aura', { tags: ['aura'], manaReservationPct: reservation });
      setRegisteredGems('poe1', [aura]);
      const build = createEmptyBuild('poe1');
      build.level = 90;
      build.tree.allocatedNodeIds = [];
      build.config.customMods = 'Removes all mana';
      build.skills = [{ id: 'aura', label: 'Aura', enabled: true, gems: [gem(aura.id)] }];
      build.items = { body: { id: 'body', name: 'Synthetic Reserved Life Armour', baseName: 'Armour',
        rarity: 'RARE', slotType: 'Body Armour', quality: 0, implicits: [],
        explicits: ['+34 to maximum Energy Shield per 100 Reserved Life'] } };
      build.equipped = { 'Body Armour': 'body' };
      const result = calculateBuild(build);
      const life = result.defence.life;
      const reserved = Math.min(life, Math.ceil(life * reservation / 100));
      const source = result.breakdowns.find((r) => r.label === 'Maximum Energy Shield')?.sources
        .find((s) => s.source === 'Synthetic Reserved Life Armour (Reserved Life)');
      expect(source?.value).toBe(Math.floor(reserved / 100) * 34);
    } finally {
      setRegisteredGems('poe1', previous);
    }
  });

  it('averages Seismic Cry with its quality cooldown and linked More Duration level/quality modifiers', () => {
    const cry = def('cry', 'Seismic Cry', { skillData: { duration: 3.4, cooldown: 8 },
      qualityCompiledMods: [{ name: 'CooldownRecovery', type: 'INC', value: 2, flags: 0, keywordFlags: 0 }] });
    const duration = def('duration', 'More Duration', { category: 'support',
      compiledMods: [{ name: 'Duration', type: 'MORE', value: 39, flags: 0, keywordFlags: 0 }],
      qualityCompiledMods: [{ name: 'Duration', type: 'MORE', value: 0.5, flags: 0, keywordFlags: 0 }] });
    const group = { id: 'cry', label: 'Cry', enabled: true, gems: [gem('cry', 20, 20), gem('duration', 20, 20)] };
    const lookup = (id: string) => [cry, duration].find((g) => g.id === id);
    const timing = resolveWarcryBuffTiming(cry, group.gems[0]!, group, new ModDB(), lookup);
    expect(timing.cooldownInc).toBe(40);
    expect(timing.durationMore).toBe(1.53); // ModDB rounds combined MORE to two decimals.
    const uptime = Math.min(1, timing.duration * timing.durationMore / (timing.cooldown / (1 + timing.cooldownInc / 100)));
    expect(Math.floor(5 * 4 * uptime)).toBe(18);
    group.gems[1]!.enabled = false;
    expect(resolveWarcryBuffTiming(cry, group.gems[0]!, group, new ModDB(), lookup).durationMore).toBe(1);
  });

  it.each([[20, 0, 19], [21, 0, 20], [20, 50, 28]])('Vaal RF level %s and buff effect %s grants %s%% more spell damage', (level, effect, expected) => {
    const rf = def('rf', 'Vaal Righteous Fire');
    const db = new ModDB();
    db.addMod({ name: 'BuffEffect', type: 'INC', value: effect, flags: 0, keywordFlags: 0, source: 'Synthetic' });
    evaluatePersistentBuffAndStanceSkills([{ id: 'rf', label: 'RF', enabled: true,
      gems: [{ ...gem('rf', level), enableGlobal1: false, enableGlobal2: true }] }], 1, 'poe1', db, new ModDB(), () => rf);
    expect(db.more('Damage', ModFlag.Spell)).toBeCloseTo(1 + expected / 100, 10);
    expect(db.more('Damage', ModFlag.Attack)).toBe(1);
  });

  it('Vaal RF preserves the canonical aura-calculated modifier exactly once', () => {
    const rf = def('rf', 'Vaal Righteous Fire');
    const db = new ModDB();
    db.addMod({ name: 'Damage', type: 'MORE', value: 23, flags: ModFlag.Spell, keywordFlags: 0,
      source: 'Aura/Buff: Vaal Righteous Fire (Lv.20)' });
    evaluatePersistentBuffAndStanceSkills([{ id: 'rf', label: 'RF', enabled: true,
      gems: [{ ...gem('rf'), enableGlobal2: true }] }], 1, 'poe1', db, new ModDB(), () => rf);
    expect(db.more('Damage', ModFlag.Spell)).toBeCloseTo(1.23, 10);
  });
});

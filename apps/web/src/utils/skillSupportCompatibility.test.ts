import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import type { Build, GemDefinition, Locale } from '@webpob/core';
import { createEmptyBuild, getGemsForGame, registerGemsData, type CompactGemsPayload } from '@webpob/data';
import { calculateBuild } from '@webpob/calc';
import { GemEngravingPanel } from '../components/GemEngravingPanel';
import { GemSearchPicker, SkillsTab } from '../components/SkillsTab';
import { createEmptyCalcOutput } from './emptyCalcOutput';
import { GEM_ENGRAVING_TEST_IDS } from './gemEngravingContract';
import {
  analyzeSkillGroupSupportStatus,
  formatSupportStatusBadge,
  formatSupportStatusTooltip,
} from './skillSupportCompatibility';

const hooks = vi.hoisted(() => ({ cursor: 0, slots: [] as any[], effects: [] as Array<() => void>, dirty: false }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: any) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? initial() : initial;
    return [hooks.slots[index], (next: any) => {
      const value = typeof next === 'function' ? next(hooks.slots[index]) : next;
      if (!Object.is(value, hooks.slots[index])) { hooks.slots[index] = value; hooks.dirty = true; }
    }];
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.slots)) hooks.slots[index] = { current: initial };
    return hooks.slots[index];
  },
  useMemo: (factory: () => unknown, deps: unknown[]) => {
    const index = hooks.cursor++;
    const previous = hooks.slots[index];
    if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
      hooks.slots[index] = { deps, value: factory() };
    }
    return hooks.slots[index].value;
  },
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    const index = hooks.cursor++;
    const previous = hooks.slots[index];
    if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
      hooks.slots[index] = { deps, cleanup: previous?.cleanup };
      hooks.effects.push(() => { previous?.cleanup?.(); hooks.slots[index].cleanup = effect(); });
    }
  },
}));
vi.mock('../workers/calcWorkerClient', () => ({
  calculateBatchInWorker: vi.fn(async () => ({})),
  rankSupportGemsInWorker: vi.fn(async () => []),
}));

const store = {
  build: createEmptyBuild('poe2'),
  locale: 'zh-CN' as Locale,
  calc: createEmptyCalcOutput(createEmptyBuild('poe2')),
  treeRevision: 0,
  transformBuild: vi.fn((transform: (build: Build) => Build) => { store.build = transform(store.build); }),
  setMainSkillGroup: vi.fn(),
  addSkillGroup: vi.fn(),
  addGrantedSkillGroup: vi.fn(),
  removeSkillGroup: vi.fn(),
  toggleSkillGroup: vi.fn(),
  updateSkillGroup: vi.fn(),
  removeGemFromGroup: vi.fn(),
  updateGem: vi.fn(),
  updateConfig: vi.fn(),
  moveSkillGroup: vi.fn(),
  duplicateSkillGroup: vi.fn(),
};
vi.mock('../store/useWebPobStore', () => ({ useWebPobStore: () => store }));

const poe2Payload = JSON.parse(
  readFileSync(new URL('../../public/data/poe2-gems.json', import.meta.url), 'utf8'),
) as CompactGemsPayload;
registerGemsData('poe2', poe2Payload);
const poe2Gems = getGemsForGame('poe2');

function elements(node: any): any[] {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  return [node, ...elements(node.props?.children)];
}
function textOf(node: any): string {
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (node && typeof node === 'object') return textOf(node.props?.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
function renderComponent<T>(fn: () => T): T {
  let out!: T;
  let guard = 0;
  do {
    if (++guard > 20) throw new Error('Render loop did not settle');
    hooks.cursor = 0;
    hooks.dirty = false;
    out = fn();
    for (const eff of hooks.effects.splice(0)) eff();
  } while (hooks.dirty);
  return out;
}

const mkGem = (id: string, overrides: Partial<GemDefinition> = {}): GemDefinition => ({
  id,
  game: 'poe2',
  name: { en: id, zh: id, zhTw: id },
  category: 'active',
  color: 'blue',
  tags: ['spell'],
  stats: [],
  modFlags: 0,
  keywordFlags: 0,
  ...overrides,
});

beforeEach(() => {
  for (const slot of hooks.slots) slot?.cleanup?.();
  hooks.cursor = 0;
  hooks.slots = [];
  hooks.effects = [];
  hooks.dirty = false;
  vi.clearAllMocks();
  vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
});

describe('skillSupportCompatibility — PoE 2 & PoE 1 rules', () => {
  it.each([true, false])('checks Plague Bearer sockets (enabled=%s) and picker against both effects', enabled => {
    const plague: GemDefinition = {
      ...poe2Gems.find(g => g.name.en === 'Plague Bearer')!,
      additionalSkillTypeSets: [{
        id: 'PlagueBearerNovaPlayer',
        skillTypes: ['Area', 'UsableWhileMoving', 'Nova', 'Physical', 'Chaos', 'Hit', 'UsableWhileShapeshifted'],
      }],
    };
    const allowed = [
      'Astral Projection', 'Bursting Plague', 'Execute II', 'Chaos Mastery', 'Physical Mastery',
      'Vitality I', 'Vitality II', 'Cannibalism I', 'Efficiency I', 'Efficiency II', 'Momentum', 'Hourglass',
    ].map(name => poe2Gems.find(g => g.name.en === name)!);
    const blocked = ['Spell', 'Projectile'].map(type =>
      mkGem(type, { category: 'support', requireSkillTypes: [type] }));
    const build = createEmptyBuild('poe2');
    // Test tiers in separate sockets so duplicate-family checks don't mask compatibility.
    for (const candidate of [...allowed, ...blocked]) {
      const group = {
        id: 'plague', label: '', enabled: true, gems: [
          { instanceId: 'active', gemId: plague.id, enabled: true, level: 20, quality: 0 },
          { instanceId: 'row', gemId: candidate.id, enabled, level: 1, quality: 0 },
        ],
      };
      build.skills = [group];
      const analysis = analyzeSkillGroupSupportStatus(build, group, [plague, candidate], 'zh-CN');
      const ok = allowed.includes(candidate);
      const expected = { ok, typeCompatible: ok, kind: ok ? 'compatible' : 'skill_type_mismatch' };
      expect(analysis.socketedStatusByInstanceId.get('row'), candidate.id).toMatchObject(expected);
      expect(analysis.evaluateCandidate(candidate, 'row'), candidate.id).toMatchObject(expected);
    }
  });

  it('keeps added types, minion types and blocked effects separate for disabled sockets and picker', () => {
    const active = mkGem('active', {
      skillTypes: ['Persistent'], cannotBeSupported: true,
      additionalSkillTypeSets: [
        { skillTypes: ['Nova'], minionSkillTypes: ['Hit'] },
        { skillTypes: ['Bow'], cannotBeSupported: true },
      ],
    });
    const adder = mkGem('adder', { category: 'support', requireSkillTypes: ['Nova'], addSkillTypes: ['Area'] });
    const hit = mkGem('hit', { category: 'support', requireSkillTypes: ['Hit', 'Area', 'AND'] });
    const blocked = [
      { ...hit, id: 'ignore', ignoreMinionTypes: true },
      mkGem('bow', { category: 'support', requireSkillTypes: ['Bow'] }),
      mkGem('buff', { category: 'support', requireSkillTypes: ['Persistent'] }),
    ];
    const catalog = [active, adder, hit, ...blocked];
    const build = createEmptyBuild('poe2');
    const group = { id: 'g', label: '', enabled: true, gems: catalog.map(({ id }, index) => ({
      instanceId: id, gemId: id, enabled: index < 2, level: 1, quality: 0,
    })) };
    build.skills = [group];
    const analysis = analyzeSkillGroupSupportStatus(build, group, catalog, 'en');
    for (const gem of [hit, ...blocked]) {
      expect(analysis.socketedStatusByInstanceId.get(gem.id)?.ok).toBe(gem === hit);
      expect(analysis.evaluateCandidate(gem).ok).toBe(gem === hit);
    }
    expect(analysis.evaluateCandidate(hit, 'adder').ok).toBe(false);
  });

  it('detects incompatible real PoE 2 supports, same-family tiered duplicates, and Lineage 1-per-character conflicts', () => {
    const spark = poe2Gems.find((g) => g.name.en === 'Spark')!;
    const rapid1 = poe2Gems.find((g) => g.name.en === 'Rapid Attacks I')!;
    const rapid2 = poe2Gems.find((g) => g.name.en === 'Rapid Attacks II')!;
    const conc1 = poe2Gems.find((g) => g.name.en === 'Concentrated Area' || g.name.en === 'Arcane Tempo' || g.name.en === 'Rapid Casting I')!;
    const rapidCast1 = poe2Gems.find((g) => g.name.en === 'Rapid Casting I')!;
    const rapidCast2 = poe2Gems.find((g) => g.name.en === 'Rapid Casting II')!;
    const atalui = poe2Gems.find((g) => g.name.en === "Atalui's Bloodletting")!;
    const heraldOfIce = poe2Gems.find((g) => g.name.en === 'Herald of Ice')!;
    expect(spark).toBeDefined();
    expect(rapid1).toBeDefined();
    expect(rapid2).toBeDefined();
    expect(conc1).toBeDefined();
    expect(rapidCast1).toBeDefined();
    expect(rapidCast2).toBeDefined();
    expect(atalui).toBeDefined();
    expect(heraldOfIce).toBeDefined();

    const build: Build = {
      ...createEmptyBuild('poe2'),
      mainSkillGroupId: 'g1',
      skills: [
        {
          id: 'g1',
          label: '电球主技能',
          enabled: true,
          gems: [
            { instanceId: 'a1', gemId: spark.id, level: 20, quality: 0, enabled: true },
            { instanceId: 's_bad', gemId: rapid1.id, level: 1, quality: 0, enabled: true },
            { instanceId: 's_rc1', gemId: rapidCast1.id, level: 1, quality: 0, enabled: true },
            { instanceId: 's_rc2', gemId: rapidCast2.id, level: 1, quality: 0, enabled: true },
            { instanceId: 's_lin1', gemId: atalui.id, level: 1, quality: 0, enabled: true },
          ],
        },
        {
          id: 'g2',
          label: '副技能组',
          enabled: true,
          gems: [
            { instanceId: 'a2', gemId: spark.id, level: 20, quality: 0, enabled: true },
            { instanceId: 's_lin2', gemId: atalui.id, level: 1, quality: 0, enabled: true },
          ],
        },
        {
          id: 'g3',
          label: '光环组',
          enabled: true,
          gems: [
            { instanceId: 'a3', gemId: heraldOfIce.id, level: 20, quality: 0, enabled: true },
            { instanceId: 's_lin3', gemId: atalui.id, level: 1, quality: 0, enabled: true },
          ],
        },
      ],
    };

    const analysis1 = analyzeSkillGroupSupportStatus(build, build.skills[0], poe2Gems, 'zh-CN');
    expect(analysis1.hasActiveSkills).toBe(true);
    // Attack support cannot support Spark (Spell)
    expect(analysis1.socketedStatusByInstanceId.get('s_bad')).toMatchObject({
      kind: 'skill_type_mismatch',
      typeCompatible: false,
      ok: false,
    });
    // Rapid Casting II supersedes Rapid Casting I in the same group
    expect(analysis1.socketedStatusByInstanceId.get('s_rc2')).toMatchObject({
      kind: 'compatible',
      typeCompatible: true,
      ok: true,
    });
    expect(analysis1.socketedStatusByInstanceId.get('s_rc1')).toMatchObject({
      kind: 'duplicate_family',
      typeCompatible: true,
      ok: false,
      conflictingGem: rapidCast2,
    });
    // Atalui's Bloodletting is a PoE 2 Lineage support enabled in g1 and g2
    expect(analysis1.socketedStatusByInstanceId.get('s_lin1')).toMatchObject({
      kind: 'lineage_conflict',
      typeCompatible: true,
      ok: false,
      otherGroupLabels: ['副技能组', '光环组'],
    });
    // Persistent Herald of Ice rejects Atalui's Bloodletting (excludeSkillTypes includes Persistent)
    const analysis3 = analyzeSkillGroupSupportStatus(build, build.skills[2], poe2Gems, 'zh-CN');
    expect(analysis3.socketedStatusByInstanceId.get('s_lin3')).toMatchObject({
      kind: 'skill_type_mismatch',
      typeCompatible: false,
      ok: false,
    });

    // Candidate evaluation respects replaceInstanceId (replacing Rapid Casting I with Rapid Casting III/II)
    expect(analysis1.evaluateCandidate(rapidCast1).kind).toBe('duplicate_family');
    expect(analysis1.evaluateCandidate(rapid1).kind).toBe('skill_type_mismatch');
    expect(analysis1.evaluateCandidate(rapid2).kind).toBe('skill_type_mismatch');
  });

  it('supports PoE 1 supportGemsOnly and Awakened vs base family precedence with trilingual badges', () => {
    const itemSkill = mkGem('poe1_item_icestorm', {
      game: 'poe1',
      name: { en: 'Icestorm', zh: '冰风暴', zhTw: '冰風暴' },
      skillTypes: ['Spell', 'Damage', 'Area', 'Duration', 'Cold'],
    });
    const empower = mkGem('poe1_empower', {
      game: 'poe1',
      category: 'support',
      name: { en: 'Empower Support', zh: '赋予（辅）', zhTw: '賦予輔助' },
      tags: ['support'],
      requireSkillTypes: ['Spell'],
      supportGemsOnly: true,
    } as any);
    const echo = mkGem('poe1_echo', {
      game: 'poe1',
      category: 'support',
      name: { en: 'Spell Echo Support', zh: '施法回响（辅）', zhTw: '施法迴響輔助' },
      tags: ['support', 'spell'],
      requireSkillTypes: ['Spell'],
    });
    const awakenedEcho = mkGem('poe1_awakened_echo', {
      game: 'poe1',
      category: 'support',
      name: { en: 'Awakened Spell Echo Support', zh: '强辅·施法回响', zhTw: '覺醒施法迴響輔助' },
      tags: ['support', 'spell', 'awakened'],
      requireSkillTypes: ['Spell'],
    });
    const catalog = [itemSkill, empower, echo, awakenedEcho];
    const build: Build = {
      ...createEmptyBuild('poe1'),
      mainSkillGroupId: 'g1',
      skills: [
        {
          id: 'g1',
          label: 'Icestorm',
          source: 'Item:The Whispering Ice',
          enabled: true,
          gems: [
            { instanceId: 'a1', gemId: itemSkill.id, level: 1, quality: 0, enabled: true, fromItem: true },
            { instanceId: 's_emp', gemId: empower.id, level: 4, quality: 0, enabled: true },
            { instanceId: 's_echo', gemId: echo.id, level: 20, quality: 20, enabled: true },
            { instanceId: 's_aw_echo', gemId: awakenedEcho.id, level: 5, quality: 20, enabled: true },
          ],
        },
      ],
    };

    for (const locale of ['en', 'zh-CN', 'zh-TW'] as const) {
      const analysis = analyzeSkillGroupSupportStatus(build, build.skills[0], catalog, locale);
      const empStatus = analysis.socketedStatusByInstanceId.get('s_emp')!;
      expect(empStatus.kind).toBe('support_gems_only');
      expect(formatSupportStatusBadge(empStatus, locale, 'socketed')).toBeTruthy();
      expect(formatSupportStatusTooltip(empStatus, locale)).toBeTruthy();

      const echoStatus = analysis.socketedStatusByInstanceId.get('s_echo')!;
      expect(echoStatus.kind).toBe('duplicate_family');
      expect(echoStatus.conflictingGem?.id).toBe(awakenedEcho.id);
      expect(formatSupportStatusBadge(echoStatus, locale, 'socketed')).toBeTruthy();
      expect(formatSupportStatusTooltip(echoStatus, locale)).toContain(
        locale === 'en' ? 'Awakened Spell Echo Support' : locale === 'zh-CN' ? '强辅·施法回响' : '覺醒施法迴響輔助',
      );
      expect(analysis.socketedStatusByInstanceId.get('s_aw_echo')?.kind).toBe('compatible');
    }
  });

  it('filters incompatible supports by default in GemSearchPicker and offers one-click recovery', () => {
    const spark = poe2Gems.find((g) => g.name.en === 'Spark')!;
    const rapid1 = poe2Gems.find((g) => g.name.en === 'Rapid Attacks I')!;
    const rapidCast1 = poe2Gems.find((g) => g.name.en === 'Rapid Casting I')!;
    const catalog = [spark, rapid1, rapidCast1];
    const build: Build = {
      ...createEmptyBuild('poe2'),
      mainSkillGroupId: 'g1',
      skills: [
        {
          id: 'g1',
          label: 'Spark',
          enabled: true,
          gems: [{ instanceId: 'a1', gemId: spark.id, level: 20, quality: 0, enabled: true }],
        },
      ],
    };

    let props = {
      build,
      groupId: 'g1',
      gemsCatalog: catalog,
      locale: 'zh-CN' as Locale,
      globalQuery: '',
      hasActiveGem: true,
      socketedSupports: [],
      onAddOrReplaceGem: vi.fn(),
    };
    let rendered: ReactElement = renderComponent(() => GemSearchPicker(props));
    const byId = (id: string) => elements(rendered).find((n) => n.props?.['data-testid'] === id);
    const allById = (id: string) => elements(rendered).filter((n) => n.props?.['data-testid'] === id);

    // Open dropdown -> only compatible support (Rapid Casting I) is shown by default
    byId('gem-picker-input').props.onFocus();
    rendered = renderComponent(() => GemSearchPicker(props));
    expect(byId('gem-picker-compat-toggle').props['aria-pressed']).toBe(true);
    expect(allById('gem-picker-option').map((n) => textOf(n))).toEqual([
      expect.stringContaining(rapidCast1.name.zh),
    ]);

    // Searching specifically for incompatible Rapid Attacks I exposes recovery button
    byId('gem-picker-input').props.onChange({ target: { value: 'Rapid Attacks' } });
    rendered = renderComponent(() => GemSearchPicker(props));
    expect(allById('gem-picker-option')).toHaveLength(0);
    const showIncompatBtn = byId('gem-picker-show-incompatible-btn');
    expect(showIncompatBtn).toBeDefined();
    expect(textOf(showIncompatBtn)).toContain('1');

    // Clicking recovery turns off onlyCompatible and reveals Rapid Attacks I with incompatible badge
    showIncompatBtn.props.onClick();
    rendered = renderComponent(() => GemSearchPicker(props));
    expect(byId('gem-picker-compat-toggle').props['aria-pressed']).toBe(false);
    const options = allById('gem-picker-option');
    expect(options).toHaveLength(1);
    expect(options[0].props['data-support-status']).toBe('skill_type_mismatch');
    expect(textOf(byId('gem-picker-compat-badge'))).toBe('不兼容');
  });

  it('renders socketed incompatible/conflict badges in SkillsTab and compatibility warning in GemEngravingPanel', () => {
    const spark = poe2Gems.find((g) => g.name.en === 'Spark')!;
    const rapid1 = poe2Gems.find((g) => g.name.en === 'Rapid Attacks I')!;
    const rapidCast1 = poe2Gems.find((g) => g.name.en === 'Rapid Casting I')!;
    const rapidCast2 = poe2Gems.find((g) => g.name.en === 'Rapid Casting II')!;
    store.locale = 'zh-CN';
    store.build = {
      ...createEmptyBuild('poe2'),
      mainSkillGroupId: 'g1',
      skills: [
        {
          id: 'g1',
          label: '电球主技能',
          enabled: true,
          gems: [
            { instanceId: 'a1', gemId: spark.id, level: 20, quality: 0, enabled: true },
            { instanceId: 's_bad', gemId: rapid1.id, level: 1, quality: 0, enabled: true },
            { instanceId: 's_rc1', gemId: rapidCast1.id, level: 1, quality: 0, enabled: true },
            { instanceId: 's_rc2', gemId: rapidCast2.id, level: 1, quality: 0, enabled: true },
          ],
        },
      ],
    };
    store.calc = createEmptyCalcOutput(store.build);

    const skillsRendered = renderComponent(() => SkillsTab());
    const badges = elements(skillsRendered).filter(
      (n) => n.props?.['data-testid'] === 'socketed-support-status-badge',
    );
    expect(badges.map((b) => [b.props['data-support-status'], textOf(b)])).toEqual([
      ['skill_type_mismatch', '不兼容当前技能'],
      ['duplicate_family', '同系列不叠加'],
    ]);

    // Reset hooks before rendering standalone GemEngravingPanel inspecting incompatible Rapid Attacks I
    hooks.cursor = 0;
    hooks.slots = [];
    hooks.effects = [];
    const panelRendered = renderComponent(() =>
      GemEngravingPanel({
        build: store.build,
        gemsCatalog: [spark, rapid1, rapidCast1, rapidCast2],
        locale: 'zh-CN',
        query: '',
        onQueryChange: vi.fn(),
        inspectTarget: { gemId: rapid1.id, level: 1, quality: 0, targetGroupId: 'g1', nonce: 1 },
        onEquipGem: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    const warning = elements(panelRendered).find(
      (n) => n.props?.['data-testid'] === 'gem-engraving-compat-warning',
    );
    expect(warning).toBeDefined();
    expect(warning.props['data-support-status']).toBe('skill_type_mismatch');
    expect(textOf(warning)).toContain('无法辅助当前技能');
    const select = elements(panelRendered).find(
      (n) => n.props?.['data-testid'] === GEM_ENGRAVING_TEST_IDS.targetGroupSelect,
    );
    expect(textOf(select)).toContain('不兼容');
  });

  it('prevents same-family PoE 2 tiered supports from double-dipping in live calculateBuild DPS', () => {
    const spark = poe2Gems.find((g) => g.name.en === 'Spark')!;
    const rapidCast1 = poe2Gems.find((g) => g.name.en === 'Rapid Casting I')!;
    const rapidCast2 = poe2Gems.find((g) => g.name.en === 'Rapid Casting II')!;
    const rapidAttacks1 = poe2Gems.find((g) => g.name.en === 'Rapid Attacks I')!;

    const mkBuild = (supportIds: string[]): Build => ({
      ...createEmptyBuild('poe2'),
      level: 80,
      classId: 'Sorceress',
      mainSkillGroupId: 'g1',
      skills: [
        {
          id: 'g1',
          label: 'Spark',
          enabled: true,
          gems: [
            { instanceId: 'a1', gemId: spark.id, level: 20, quality: 0, enabled: true },
            ...supportIds.map((gemId, idx) => ({
              instanceId: `s_${idx}`,
              gemId,
              level: 1,
              quality: 0,
              enabled: true,
            })),
          ],
        },
      ],
    });

    const baseOut = calculateBuild(mkBuild([]));
    const withBadOut = calculateBuild(mkBuild([rapidAttacks1.id]));
    const withTier2Out = calculateBuild(mkBuild([rapidCast2.id]));
    const withBothTiersOut = calculateBuild(mkBuild([rapidCast1.id, rapidCast2.id]));

    // Incompatible attack support must have zero effect on Spark DPS/cast speed
    expect(withBadOut.offence.totalDps).toBeCloseTo(baseOut.offence.totalDps, 6);
    expect(withBadOut.offence.speed).toBeCloseTo(baseOut.offence.speed, 6);
    // Stacking Rapid Casting I + Rapid Casting II must equal Rapid Casting II alone (higher tier wins)
    expect(withTier2Out.offence.speed).toBeGreaterThan(baseOut.offence.speed);
    expect(withBothTiersOut.offence.speed).toBeCloseTo(withTier2Out.offence.speed, 6);
    expect(withBothTiersOut.offence.totalDps).toBeCloseTo(withTier2Out.offence.totalDps, 6);
  });
});

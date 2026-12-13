import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import type { Build, CalcOutput, Locale, Mod } from '@webpob/core';
import { createEmptyBuild, getTreeForGame, registerTreeData } from '@webpob/data';
import { buildToPobXml, xmlToBuild } from '@webpob/codec';
import { calculateBuild } from '../engine.js';
import { runCalcSetup } from '../calcSetup.js';
import { runCalcDefence } from '../calcDefence.js';
// Load frontend checks at runtime: the calc package intentionally has no React/JSX dependency.
const webRequire = createRequire(new URL('../../../../apps/web/package.json', import.meta.url));
const { createElement } = webRequire('react');
const { renderToStaticMarkup } = webRequire('react-dom/server');
const loadWebModule = (relativePath: string) => import(new URL(`../../../../apps/web/src/${relativePath}`, import.meta.url).href);
const { analyzeConfigRelevance } = await loadWebModule('utils/configRelevance.ts');
const { localizeBreakdownSource } = await loadWebModule('utils/breakdownSourceLabel.ts');
const { ConfigTab } = await loadWebModule('components/ConfigTab.tsx');
const { SidebarStats } = await loadWebModule('components/SidebarStats.tsx');

const store = vi.hoisted(() => ({
  build: undefined as unknown as Build,
  calc: undefined as unknown as CalcOutput,
  locale: 'en' as Locale,
  calcReady: true,
  dataLoading: false,
  updateConfig: vi.fn(),
}));
vi.mock('../../../../apps/web/src/store/useWebPobStore', () => ({ useWebPobStore: () => store }));
vi.mock('../../../../apps/web/src/components/BuildInspector', () => ({ useBuildInspector: () => vi.fn() }));
vi.mock('@webpob/calc/diagnostics', () => ({ analyzeBuildDiagnostics: () => [] }));

const nightguardMods = [
  'Removes all Spirit',
  'Base Maximum Nightguard is 100',
  '+10 to Maximum Nightguard per level',
  'If you would lose Energy Shield or Life from taking Damage, Reserve that much Nightguard instead if able',
].join('\n');

function makeBuild(reservedNightguard?: number): Build {
  const build = createEmptyBuild('poe2');
  build.level = 50;
  build.tree.allocatedNodeIds = [];
  build.items = {};
  build.equipped = {};
  build.skills = [];
  build.config = {
    ...build.config,
    enemyIsBoss: 'None',
    reservedNightguard,
    // Upstream #2764 deliberately adds Darkness, which must not increase Nightguard.
    customMods: `${nightguardMods}\n+5 to Maximum Darkness`,
    rawInputs: {
      enemyDamageType: 'Spell', enemyCritChance: 0,
      enemyPhysicalDamage: 100, enemyFireDamage: 0, enemyColdDamage: 0,
      enemyLightningDamage: 0, enemyChaosDamage: 0,
    },
  };
  return build;
}

const mod = (name: string, value: number, type: Mod['type'] = 'OVERRIDE'): Mod => ({
  name, value, type, flags: 0, keywordFlags: 0, source: 'Synthetic regression',
});

function hitDefence(reserved: number, life = 100) {
  const build = makeBuild(reserved);
  const setup = runCalcSetup(build);
  setup.db.addMods([
    mod('Life', life), mod('EnergyShield', 0), mod('Armour', 0), mod('Evasion', 0),
    mod('LifeRegen', 0), mod('LifeRegenPercent', 0),
    ...['Fire', 'Cold', 'Lightning', 'Chaos'].map(type => mod(`${type}Resist`, 0)),
  ]);
  return runCalcDefence(build, setup).defence;
}

function xmlWithInputs(inputs: string, game: 'poe1' | 'poe2' = 'poe2') {
  const build = createEmptyBuild(game);
  return buildToPobXml(build).replace(/<Config[\s\S]*?<\/Config>/, `<Config>${inputs}</Config>`);
}

describe('PoE 2 Nightguard reservation (#2764)', () => {
  it('keeps the level-scaled total separate from Darkness and publishes all reservation stats', () => {
    const build = makeBuild(30);
    const setup = runCalcSetup(build);
    const result = runCalcDefence(build, setup);
    expect(result.defence).toMatchObject({
      nightguard: 600, nightguardReserved: 30, nightguardUnreserved: 570, darkness: 600,
    });
    expect(setup.db.sum('BASE', 'Darkness')).toBe(5);
    expect(setup.db.getEvalContext().stats).toMatchObject({
      Nightguard: 600, ReservedNightguard: 30, UnreservedNightguard: 570,
    });
  });

  it.each([[9999, 600, 0], [-30, 0, 600], [30.9, 30, 570], [0, 0, 600]])(
    'clamps and floors reservation %s', (reserved, expected, unreserved) => {
      expect(calculateBuild(makeBuild(reserved)).defence).toMatchObject({
        nightguard: 600, nightguardReserved: expected, nightguardUnreserved: unreserved,
      });
    },
  );

  it.each(['reservedNightguard', 'reservedDarkness'])('accepts raw %s as a compatibility fallback', key => {
    const build = makeBuild();
    build.config.rawInputs = { [key]: 30 };
    expect(calculateBuild(build).defence.nightguardUnreserved).toBe(570);
    build.config.reservedNightguard = 0;
    expect(calculateBuild(build).defence.nightguardUnreserved).toBe(600);
  });

  it('gives the canonical raw input precedence and ignores reservations without Nightguard or in PoE 1', () => {
    const build = makeBuild();
    build.config.rawInputs = { reservedNightguard: 30, reservedDarkness: 50 };
    expect(calculateBuild(build).defence.nightguardReserved).toBe(30);
    build.config.customMods = '';
    expect(calculateBuild(build).defence).not.toHaveProperty('nightguard');
    build.game = 'poe1';
    build.config.reservedNightguard = 30;
    expect(runCalcSetup(build).db.sum('BASE', 'ReservedNightguard')).toBe(0);
  });

  it('uses only unreserved Nightguard for whole-hit Max Hit and repeated-hit EHP', () => {
    const total = hitDefence(0);
    const partial = hitDefence(30);
    const full = hitDefence(9999);
    expect(total.maxPhysHitTaken).toBe(600);
    expect(partial.maxPhysHitTaken).toBe(570);
    expect(full.maxPhysHitTaken).toBe(100);
    // At 100 damage/hit: six, five, or zero reservations, then one lethal Life hit.
    expect(total.effectiveHitPool).toBe(700);
    expect(partial.effectiveHitPool).toBe(600);
    expect(full.effectiveHitPool).toBe(100);
    expect(hitDefence(30, 1000).maxPhysHitTaken).toBe(1000);
  });

  it.each([
    '<Input name="reservedNightguard" number="30" />',
    '<Input name="reservedDarkness" number="30" />',
    '<Input name="reservedDarkness" number="50" /><Input name="reservedNightguard" number="30" />',
    '<Input name="reservedNightguard" number="30" /><Input name="reservedDarkness" number="50" />',
  ])('round-trips and migrates XML inputs independent of element order: %s', inputs => {
    const build = xmlToBuild(xmlWithInputs(`${inputs}<Input name="multiplierDarkness" number="7" />`));
    expect(build.config.reservedNightguard).toBe(30);
    expect(build.config.rawInputs).not.toHaveProperty('reservedDarkness');
    expect(build.config.darkness).toBe(7);
    const xml = buildToPobXml(build);
    expect(xml.match(/name="reservedNightguard"/g)).toHaveLength(1);
    expect(xml).toContain('name="reservedNightguard" number="30"');
    expect(xml).not.toContain('name="reservedDarkness"');
    expect(xmlToBuild(xml).config).toMatchObject({ reservedNightguard: 30, darkness: 7 });
  });

  it('lets explicit zero override legacy reservation and clears stale raw values on export', () => {
    const build = xmlToBuild(xmlWithInputs('<Input name="reservedNightguard" number="-5" /><Input name="reservedDarkness" number="30" />'));
    expect(build.config.reservedNightguard).toBe(0);
    build.config.rawInputs = { reservedNightguard: 50, reservedDarkness: 80 };
    expect(buildToPobXml(build)).not.toMatch(/name="reserved(?:Nightguard|Darkness)"/);
    const poe1 = xmlToBuild(xmlWithInputs('<Input name="reservedDarkness" number="30" />', 'poe1'));
    expect(poe1.config.reservedNightguard).toBeUndefined();
    expect(poe1.config.rawInputs?.reservedDarkness).toBe(30);
  });

  it('exposes a localized breakdown with total, reserved and unreserved amounts', () => {
    const row = calculateBuild(makeBuild(30)).breakdowns.find(row => row.label === 'Nightguard')!;
    expect(row).toMatchObject({ labelZh: '夜卫', labelZhTw: '夜衛', total: 600 });
    expect(row.sources.map(source => source.value)).toEqual([600, 30, 570]);
    expect(row.note).toContain('unreserved: 570');
    expect(row.noteZh).toContain('未预留：570');
    expect(row.noteZhTw).toContain('未預留：570');
    for (const locale of ['zh-CN', 'zh-TW'] as const) {
      expect(row.sources.map(source => localizeBreakdownSource(source.source, locale, 'poe2')).join(' ')).not.toMatch(/[a-z]/i);
    }
    expect(calculateBuild(createEmptyBuild('poe2')).breakdowns.some(row => row.label === 'Nightguard')).toBe(false);
  });

  it('shows the control for custom mods, allocated Embrace the Night, calculated Nightguard and explicit reservations', () => {
    const build = createEmptyBuild('poe2');
    build.tree.allocatedNodeIds = [];
    expect(analyzeConfigRelevance(build).byId.reservedNightguard.visible).toBe(false);
    build.config.customMods = nightguardMods;
    expect(analyzeConfigRelevance(build).byId.reservedNightguard.visible).toBe(true);
    const calc = calculateBuild(build);
    build.config.customMods = '';
    expect(analyzeConfigRelevance(build, calc).byId.reservedNightguard.visible).toBe(true);
    const tree = getTreeForGame('poe2');
    registerTreeData({ ...tree, version: 'nightguard-test', nodes: {
      14793: { ...Object.values(tree.nodes)[0]!, id: 14793, name: { en: 'Embrace the Night', zh: '拥抱黑夜' }, stats: [] },
    } });
    build.tree.treeVersion = 'nightguard-test';
    build.tree.allocatedNodeIds = [14793];
    expect(analyzeConfigRelevance(build).byId.reservedNightguard.visible).toBe(true);
    build.tree.allocatedNodeIds = [];
    build.config.reservedNightguard = 30;
    expect(analyzeConfigRelevance(build).byId.reservedNightguard.visible).toBe(true);
    build.game = 'poe1';
    expect(analyzeConfigRelevance(build).byId.reservedNightguard).toBeUndefined();
  });

  it.each([
    ['en', 'Reserved Nightguard', 'Nightguard', 'Reserved'],
    ['zh-CN', '已预留夜卫', '夜卫', '已预留'],
    ['zh-TW', '已預留夜衛', '夜衛', '已預留'],
  ] as const)('renders the %s input, sidebar balance and reserved caption', (locale, inputLabel, label, reservedLabel) => {
    store.build = makeBuild(30);
    store.calc = calculateBuild(store.build);
    store.locale = locale;
    const config = renderToStaticMarkup(createElement(ConfigTab));
    expect(config).toContain('data-testid="config-reserved-nightguard"');
    expect(config).toContain(inputLabel);
    const sidebar = renderToStaticMarkup(createElement(SidebarStats));
    expect(sidebar).toContain('data-testid="sidebar-nightguard"');
    expect(sidebar).toContain(label);
    expect(sidebar).toContain('570 / 600');
    expect(sidebar).toContain(`${reservedLabel} 30`);
    store.build.config.reservedNightguard = 0;
    store.calc = calculateBuild(store.build);
    const unreserved = renderToStaticMarkup(createElement(SidebarStats));
    expect(unreserved).toMatch(/data-testid="sidebar-nightguard"[^]*?>600<\/span>/);
    expect(unreserved).not.toContain(`${reservedLabel} 30`);
  });
});

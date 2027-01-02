import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { calculateBuild } from '../../../packages/calc/src/index.js';
import { xmlToBuild } from '../../../packages/codec/src/index.js';
import type { EquipmentSlotId } from '../../../packages/core/src/index.js';
import type {
  CompactBaseItemsPayload, CompactGemsPayload, CompactUniquesPayload,
} from '../../../packages/data/src/index.js';
import {
  evaluate, planProbes, readUpstreamCatalog, runChunk, upstreamPaths, type Catalog, type Probe,
} from './matrixScan.js';

const GAMES = ['poe1', 'poe2'] as const;
const VERSIONS = { poe1: '3_30', poe2: '1_0' } as const;
const MODES = ['skills', 'supports', 'uniques'] as const;

function data<T>(filename: string): T {
  return JSON.parse(readFileSync(new URL(`../../../apps/web/public/data/${filename}`, import.meta.url), 'utf8')) as T;
}

// Stand in for upstream's effect metadata so catalog planning runs on machines without LuaJIT.
function catalogFixture(payload: CompactGemsPayload): Catalog {
  return {
    weapons: [],
    effects: payload.gems.map(entry => ({
      skillId: entry.id.replace(/^poe[12]_/, ''),
      name: entry.en,
      support: entry.cat === 'support',
      gemId: entry.gid ?? entry.altIds?.find(id => id.startsWith('SkillGem') || id.startsWith('SupportGem')),
      weaponTypes: entry.wreq && !entry.wreq.startsWith('Any') ? entry.wreq.split(', ') :
        entry.tags.includes('bow') ? ['Bow'] : [],
    })),
  };
}

function assertNoNaN(value: unknown, probe: string) {
  if (Number.isNaN(value)) throw new Error(`NaN in calculation for ${probe}`);
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) assertNoNaN(child, probe);
  }
}

function assertProbeXml(xml: string, id: string) {
  // Probe XML only uses elements, double-quoted attributes, and the five predefined XML entities.
  const tokens = /<\?xml [^<>]+\?>|<(\/?)(\w+)(?:\s+\w+="(?:[^"<>&]|&(?:amp|lt|gt|quot|apos);)*")*\s*(\/?)>|[^<&]+|&(?:amp|lt|gt|quot|apos);/gy;
  const open: string[] = [];
  let position = 0;
  for (const match of xml.matchAll(tokens)) {
    position += match[0].length;
    const [, close, tag, selfClosing] = match;
    if (close) {
      if (open.pop() !== tag) throw new Error(`Unbalanced XML for ${id}`);
    } else if (tag && !selfClosing) open.push(tag);
  }
  if (position !== xml.length || open.length) throw new Error(`Malformed XML for ${id}`);
}

describe.each(GAMES)('%s catalog completeness', game => {
  it('accounts for every active skill and support and equips every unique', () => {
    const gems = data<CompactGemsPayload>(`${game}-gems.json`);
    const uniques = data<CompactUniquesPayload>(`${game}-uniques.json`).uniques;
    const bases = data<CompactBaseItemsPayload>(`${game}-bases.json`).bases;
    const probes = planProbes(game, catalogFixture(gems), MODES);
    expect(new Set(probes.map(probe => probe.id)).size).toBe(probes.length);
    const activeProbes = probes.filter(probe => probe.mode === 'skills');
    const supportProbes = probes.filter(probe => probe.mode === 'supports');
    const uniqueProbes = probes.filter(probe => probe.mode === 'uniques');
    expect(activeProbes.map(probe => probe.id)).toEqual(
      gems.gems.filter(entry => entry.cat === 'active').map(entry => `skill-${entry.id}`),
    );
    const supportName = (name: string) => name.replace(/ Support$/, '');
    const supportNames = new Set(supportProbes.map(probe => supportName(probe.name)));
    expect(gems.gems.filter(entry => entry.cat === 'support' && !supportNames.has(supportName(entry.en)))
      .map(entry => entry.en)).toEqual([]);
    expect(uniqueProbes.map(probe => probe.name)).toEqual(uniques.map(entry => entry.en));

    const uniqueEntries = new Map(uniqueProbes.map((probe, index) => [probe.id, uniques[index]!]));
    const samples = new Map<string, ReturnType<typeof xmlToBuild>>();
    const weaponTypes = new Set<string>();
    const sampledLoadouts = new Set<string>();
    for (const probe of probes) {
      if (!probe.xml) {
        if (probe.mode !== 'supports' || !probe.skip) throw new Error(`Missing probe XML for ${probe.id}`);
        continue;
      }
      const xml = probe.xml;
      assertProbeXml(xml, probe.id);
      if (probe.baseline) assertProbeXml(probe.baseline.xml, probe.baseline.id);
      const entry = uniqueEntries.get(probe.id);
      let gear: string | undefined;
      if (entry) {
        const itemId = /<Item id="(\d+)">\nRarity: UNIQUE\n/.exec(xml)?.[1];
        const equipped = entry.s === 'Jewel'
          ? new RegExp(`<Socket nodeId="\\d+" itemId="${itemId}"`).test(xml)
          : xml.includes(`<Slot name="${entry.s}" itemId="${itemId}"`);
        if (!itemId || !equipped) throw new Error(`Unique ${probe.name} is missing from ${entry.s}`);
        const base = bases[entry.b];
        gear = `${entry.s}/${base?.g?.includes('buckler') ? 'Buckler' : base?.t ?? entry.b}`;
      } else {
        gear = [...xml.matchAll(/Rarity: NORMAL\n([^\n]+)/g)].map(match => match[1]).join('+');
      }
      const loadout = `${probe.mode}/${gear}`;
      if (sampledLoadouts.has(loadout)) continue;
      sampledLoadouts.add(loadout);
      const build = xmlToBuild(xml);
      if (build.game !== game || build.tree.treeVersion !== VERSIONS[game] || !build.skills[0]?.gems.length) {
        throw new Error(`Invalid build XML for ${probe.id}`);
      }
      const weapons = Object.entries(build.equipped).flatMap(([slot, id]) => {
        if (!slot.startsWith('Weapon') || !id) return [];
        const baseName = build.items[id]!.baseName;
        const base = bases[baseName];
        const type = base?.g?.includes('buckler') ? 'Buckler' : base?.t ?? baseName;
        return [type];
      });
      for (const type of weapons) weaponTypes.add(type);
      let key = `${probe.mode}/${weapons.join('+') || 'Unarmed'}`;
      if (entry) {
        const socketed = Object.values(build.tree.socketedJewels ?? {});
        const equipped = entry.s === 'Jewel' ? socketed[0] : build.equipped[entry.s as EquipmentSlotId];
        if (!equipped || build.items[equipped]?.rarity !== 'UNIQUE') {
          throw new Error(`Unique ${probe.name} is missing from ${entry.s}`);
        }
        key = `unique/${entry.s}/${entry.s.startsWith('Weapon') ? weapons.join('+') : ''}`;
      }
      if (!samples.has(key)) samples.set(key, build);
    }
    expect(samples.size).toBeGreaterThan(20);
    if (game === 'poe2') {
      expect([...weaponTypes]).toEqual(expect.arrayContaining([
        'Spear', 'Crossbow', 'Quarterstaff', 'Flail', 'Talisman', 'Trap', 'Sceptre', 'Focus', 'Buckler', 'Shield',
        'Bow', 'Wand', 'Staff', 'One Hand Mace', 'One Hand Sword', 'One Hand Axe', 'Dagger', 'Claw',
      ]));
      expect(samples.has('skills/Unarmed')).toBe(true);
    }
    for (const [sample, build] of samples) {
      assertNoNaN(calculateBuild(build), sample);
    }
  }, 45_000);

  it('filters each cohort before limiting the results', () => {
    const catalog = catalogFixture(data<CompactGemsPayload>(`${game}-gems.json`));
    const probes = game === 'poe1'
      ? planProbes(game, catalog, ['skills', 'uniques'], { filter: '/^(lightning arrow|astramentis)$/', limit: 1 })
      : planProbes(game, catalog, ['skills'], { filter: 'lightning arrow', limit: 1 });
    expect(probes.map(probe => probe.name)).toEqual(game === 'poe1' ? ['Lightning Arrow', 'Astramentis'] : ['Lightning Arrow']);
  });
});

function addSkill(probe: Probe, secondary: Probe, baselineXml = probe.xml): Probe {
  const group = secondary.xml?.match(/<Skill [\s\S]*?<\/Skill>/)?.[0];
  if (!group || !baselineXml) throw new Error(`Missing skills for ${probe.name} + ${secondary.name}`);
  return {
    ...probe, name: `${probe.name} + ${secondary.name}`,
    xml: baselineXml.replace('</SkillSet>', `${group}</SkillSet>`),
    baseline: { id: `${probe.id}-baseline`, xml: baselineXml },
  };
}

function addSupport(active: Probe, support: Probe): Probe {
  const gem = support.xml?.match(/<Gem [^>]*\/>/g)?.at(-1);
  if (!gem || !active.xml) throw new Error(`Missing gems for ${active.name} + ${support.name}`);
  return {
    ...active, mode: 'supports', name: `${active.name} + ${support.name}`,
    xml: active.xml.replace('</Skill>', `${gem}</Skill>`),
    baseline: { id: `${active.id}-baseline`, xml: active.xml },
    supportIds: support.supportIds,
  };
}

describe('live catalog parity', () => {
  it.concurrent.for(GAMES)('runs a %s batch through upstream PoB and WebPoB', { timeout: 60_000 }, async (game, context) => {
    if (process.env.WEBPOB_LIVE_LUAJIT !== '1') context.skip();
    const upstream = upstreamPaths(game);
    if (!existsSync(upstream.executable) || !existsSync(upstream.cwd)) context.skip();
    const scratch = await mkdtemp(path.join(tmpdir(), 'webpob-catalog-parity-'));
    try {
      const catalog = await readUpstreamCatalog(upstream, path.join(scratch, 'catalog'));
      const probes = planProbes(game, catalog, MODES, {
        filter: '/^(Spark|Mana Tempest|Lightning Arrow|Chain I|Armour Piercing Rounds|Rapid Clip|Cleave|Vaal Cleave|Reap|Rage|Astramentis|Tabula Rasa)$/',
      });
      const probe = (name: string, mode: Probe['mode']) => {
        const found = probes.find(row => row.name === name && row.mode === mode);
        if (!found?.xml) throw new Error(`Missing live ${game} ${mode} probe for ${name}: ${found?.skip ?? 'not planned'}`);
        return found;
      };
      const skill = (name: string) => probe(name, 'skills');
      const cleave = game === 'poe1' ? skill('Cleave') : undefined;
      const cleaveAgainstLowLife = cleave?.xml?.replace('</ConfigSet>',
        '<Input name="conditionEnemyLowLife" boolean="true"/></ConfigSet>');
      const lightningArrow = skill('Lightning Arrow');
      const lightningArrowWithRage = {
        ...lightningArrow, name: 'Lightning Arrow with 30 Rage',
        xml: lightningArrow.xml!.replace('</ConfigSet>',
          '<Input name="multiplierRage" number="30"/><Input name="customMods" string="Gain 1 Rage on Hit"/></ConfigSet>'),
        baseline: { id: `${lightningArrow.id}-baseline`, xml: lightningArrow.xml! },
      };
      const cases = game === 'poe1' ? [
        addSkill(cleave!, skill('Vaal Cleave'), cleaveAgainstLowLife), skill('Reap'), lightningArrow,
        probe('Rage', 'supports'), probe('Astramentis', 'uniques'), probe('Tabula Rasa', 'uniques'),
      ] : [
        addSkill(skill('Spark'), skill('Mana Tempest')), probe('Chain I', 'supports'),
        addSupport(skill('Armour Piercing Rounds'), probe('Rapid Clip', 'supports')),
        lightningArrowWithRage, skill('Reap'), probe('Astramentis', 'uniques'),
      ];
      const files = cases.flatMap(row => [{ id: row.id, xml: row.xml! }, ...(row.baseline ? [row.baseline] : [])]);
      const records = new Map((await runChunk(upstream, files, path.join(scratch, 'smoke'))).map(record => [record.id, record]));
      const results = cases.map(row => evaluate(row, records));
      for (const result of results) {
        expect(['ERROR', 'ORACLE_SKIPPED'], `${result.name}: ${result.reason ?? ''}`).not.toContain(result.status);
      }
      for (const result of results) {
        const metric = result.differences?.find(diff => diff.metric === 'TotalDPS');
        expect(metric?.oracle, result.name).toBeGreaterThan(0);
        expect(Math.abs(metric?.relative ?? Infinity), result.name).toBeLessThanOrEqual(0.005);
        const speed = result.differences?.find(diff => diff.metric === 'Speed');
        expect(Math.abs(speed?.relative ?? Infinity), result.name).toBeLessThanOrEqual(0.005);
        if (result.name === lightningArrowWithRage.name) expect(metric?.oracle).toBeCloseTo(1.3, 2);
        if (result.name === 'Cleave + Vaal Cleave' || result.name === 'Spark + Mana Tempest') {
          expect(metric?.oracle, result.name).toBeGreaterThan(1.5);
        }
        if (result.name === 'Astramentis') {
          for (const attr of ['Str', 'Dex', 'Int']) {
            const relative = result.differences?.find(diff => diff.metric === attr)?.relative;
            expect(Math.abs(relative ?? Infinity), result.name).toBeLessThanOrEqual(0.005);
          }
        }
      }
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
});

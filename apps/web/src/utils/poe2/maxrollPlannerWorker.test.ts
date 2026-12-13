import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultReferenceServices } from '../referenceComparison';

afterEach(() => {
  vi.unstubAllGlobals();
});

const SAMPLE_PLANNER_RESPONSE = {
  id: 'sample08',
  name: 'Synthetic Sword Knight',
  class: 'StrDexFour',
  data: JSON.stringify({
    activeProfile: 0,
    profiles: [
      {
        id: 'act2',
        name: 'Act 2',
        class: 'StrDexFour',
        ascendancy: 'Duelist2',
        level: 28,
        equipment: {
          active: 0,
          variants: [
            {
              name: 'Set 1',
              items: { Weapon: '1', BodyArmour: '2' },
            },
          ],
        },
        skills: {
          active: 0,
          steps: [
            {
              name: 'Default',
              skills: [
                {
                  gems: [
                    { id: 'Metadata/Items/Gem/SkillGemBloodiedBlade', level: 10 },
                    { id: 'Metadata/Items/Gems/SupportGemRapidAttacks', level: 10 },
                  ],
                },
              ],
            },
          ],
        },
        passives: {
          active: 0,
          variants: [{ name: 'Step 1', history: [] }],
        },
      },
    ],
    items: {
      '1': {
        base: 'Metadata/Items/Weapons/TwoHandWeapons/TwoHandSwords/FourTwoHandSword8',
        rarity: 'rare',
        stats: { explicit: { 'local_physical_damage_+%': 50 } },
        mods: {
          explicit: {
            LocalIncreasedPhysicalDamagePercent2: { 'local_physical_damage_+%': 50 },
          },
        },
      },
      '2': {
        base: 'Metadata/Items/Armours/BodyArmours/FourBodyStr7',
        rarity: 'rare',
        sockets: ['Metadata/Items/SoulCores/RuneCold'],
        stats: { rune: { 'base_cold_damage_resistance_%': 14 } },
      },
    },
  }),
};

async function installInlineImportWorker() {
  vi.resetModules();
  const host = {
    onmessage: undefined as unknown as (event: { data: unknown }) => Promise<void>,
    postMessage: (_message: unknown) => {},
  };
  vi.stubGlobal('self', host);
  await import('../../workers/importPob.worker');
  let current: InlineWorker;
  class InlineWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: { message: string }) => void) | null = null;
    terminated = false;
    constructor() {
      current = this;
    }
    postMessage(message: unknown) {
      void host.onmessage({ data: message }).catch((error) => this.onerror?.({ message: String(error) }));
    }
    terminate() {
      this.terminated = true;
    }
  }
  host.postMessage = (message) => {
    if (!current.terminated) current.onmessage?.({ data: message });
  };
  vi.stubGlobal('Worker', InlineWorker);
  return { terminated: () => current.terminated };
}

describe('Maxroll PoE 2 planner worker import integration', () => {
  it('hydrates official PoE 2 catalogs + metadata index in an isolated worker and imports via proxy', async () => {
    const dataRoot = path.resolve('apps/web/public/data');
    let proxiedUrl = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const raw = String(input);
        const url = new URL(raw, 'https://example.test');
        const target = url.searchParams.get('url');
        if (target) {
          proxiedUrl = target;
          return Response.json(SAMPLE_PLANNER_RESPONSE);
        }
        const file = path.basename(url.pathname);
        const local = path.join(dataRoot, file);
        if (!fs.existsSync(local)) throw new Error(`Missing test data file: ${file}`);
        return new Response(fs.readFileSync(local), {
          headers: { 'content-type': 'application/json' },
        });
      }),
    );

    const worker = await installInlineImportWorker();
    const build = await defaultReferenceServices.remote(
      'https://maxroll.gg/poe2/planner/sample08',
      'https://example.test/api/proxy',
      () => true,
    );

    expect(typeof build).not.toBe('string');
    if (typeof build === 'string') return;
    expect(proxiedUrl).toBe('https://planners.maxroll.gg/profiles/poe2/sample08');
    expect(build.game).toBe('poe2');
    expect(build.classId).toBe('Duelist');
    expect(build.ascendancyId).toBe('Knight');
    expect(build.items[build.equipped['Weapon 1']!]?.baseName).toBe('Saw Blade');
    expect(build.items[build.equipped['Weapon 1']!]?.explicits).toContain('50% increased Physical Damage');
    expect(build.items[build.equipped['Body Armour']!]?.baseName).toBe('Full Plate');
    expect(build.items[build.equipped['Body Armour']!]?.runes).toEqual(['Glacial Rune']);
    expect(worker.terminated()).toBe(true);
  });

  it('fails closed when poe2-metadata-index.json is unavailable without calling Maxroll upstream', async () => {
    const dataRoot = path.resolve('apps/web/public/data');
    let upstreamCalled = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const raw = String(input);
        const url = new URL(raw, 'https://example.test');
        if (url.searchParams.get('url')) {
          upstreamCalled = true;
          return Response.json(SAMPLE_PLANNER_RESPONSE);
        }
        const file = path.basename(url.pathname);
        if (file === 'poe2-metadata-index.json') {
          return new Response('Unavailable', { status: 503 });
        }
        const local = path.join(dataRoot, file);
        return new Response(fs.readFileSync(local), {
          headers: { 'content-type': 'application/json' },
        });
      }),
    );

    await installInlineImportWorker();
    await expect(
      defaultReferenceServices.remote(
        'https://planners.maxroll.gg/profiles/poe2/sample08',
        'https://example.test/api/proxy',
        () => true,
      ),
    ).rejects.toThrow(/metadata index unavailable/i);
    expect(upstreamCalled).toBe(false);
  });

  it('fails closed in loadAndFetchMaxrollPoe2Planner when metadata index fails to load', async () => {
    vi.resetModules();
    const dataRoot = path.resolve('apps/web/public/data');
    let upstreamCalled = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const raw = String(input);
        const url = new URL(raw, 'https://example.test');
        if (url.searchParams.get('url')) {
          upstreamCalled = true;
          return Response.json(SAMPLE_PLANNER_RESPONSE);
        }
        const file = path.basename(url.pathname);
        if (file === 'poe2-metadata-index.json') {
          return new Response('Unavailable', { status: 503 });
        }
        const local = path.join(dataRoot, file);
        return new Response(fs.readFileSync(local), {
          headers: { 'content-type': 'application/json' },
        });
      }),
    );

    const { loadAndFetchMaxrollPoe2Planner } = await import('./importMaxrollPlanner');
    const noop = async () => {};
    await expect(
      loadAndFetchMaxrollPoe2Planner('https://maxroll.gg/poe2/planner/sample08', 'https://example.test/api/proxy', {
        ensureOfficialDataLoaded: noop,
        ensureBuildCodecDataLoaded: noop,
        ensureSecondaryDataLoaded: noop,
      }),
    ).rejects.toMatchObject({
      name: 'MaxrollPlannerImportError',
      code: 'MAXROLL_PLANNER_CATALOG_UNAVAILABLE',
    });
    expect(upstreamCalled).toBe(false);
  });
});

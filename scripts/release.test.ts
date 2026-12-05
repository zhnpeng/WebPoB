// @ts-nocheck
/** Unit tests for the release CLI helpers, using synthetic fixture data. */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as release from './release.mjs';

const {
  CF_PROJECT,
  PROD_URL,
  PROXY_SMOKE_URL,
  bumpSemver,
  buildVersionPayload,
  extractAccountIdFromDashboardUrl,
  parseWranglerDeploymentOutput,
  formatStatusTable,
  formatDeploymentsTable,
  resolveRollbackTarget,
  recordDeployLog,
  extractReleaseHighlights,
  categorizeReleaseCommits,
  buildGitHubReleaseNotes,
  resolveBuildEnv,
  validatePublicGitIdentity,
  scanPublicReleaseText,
} = release;

const RELEASES = [
  {
    version: '0.1.1',
    tag: 'v0.1.1',
    commit: 'a1b2c3d',
    deploymentId: '11111111-1111-4111-8111-111111111111',
    previewUrl: 'https://11111111.example.test',
    status: 'active',
    notes: 'Example patch release',
  },
  {
    version: '0.1.0',
    tag: 'v0.1.0',
    commit: 'b2c3d4e',
    deploymentId: '22222222-2222-4222-8222-222222222222',
    previewUrl: 'https://22222222.example.test',
    status: 'previous',
    notes: 'Example previous release',
  },
  {
    version: '0.0.9',
    tag: 'v0.0.9',
    commit: '0000001',
    deploymentId: 'deadbeef-0000-4000-8000-000000000000',
    status: 'previous',
    notes: 'older',
  },
];

const DEPLOYMENTS = [
  { id: '11111111-1111-4111-8111-111111111111', shortId: '11111111', environment: 'Production', branch: 'main', source: 'a1b2c3d', url: 'https://11111111.example.test', status: '11 minutes ago', accountId: '00000000000000000000000000000001' },
  { id: '22222222-2222-4222-8222-222222222222', shortId: '22222222', environment: 'Production', branch: 'main', source: 'c3d4e5f', url: 'https://22222222.example.test', status: '58 minutes ago', accountId: '00000000000000000000000000000001' },
  { id: '33333333-3333-4333-8333-333333333333', shortId: '33333333', environment: 'Production', branch: 'main', source: 'c3d4e5f', url: 'https://33333333.example.test', status: '1 hour ago', accountId: '00000000000000000000000000000001' },
];

const LIVE_ID = '11111111-1111-4111-8111-111111111111';

describe('constants', () => {
  it('exposes the expected Cloudflare project + URLs', () => {
    expect(CF_PROJECT).toBe('webpob');
    expect(PROD_URL).toBe('https://webpob.pages.dev');
    expect(PROXY_SMOKE_URL).toContain('/api/proxy?url=');
    expect(PROXY_SMOKE_URL).toContain('pobb.in%2FXii_bN-QbdZn%2Fraw');
  });
});

describe('bumpSemver', () => {
  it('bumps patch/minor/major', () => {
    expect(bumpSemver('0.1.0', 'patch')).toBe('0.1.1');
    expect(bumpSemver('0.1.0', 'minor')).toBe('0.2.0');
    expect(bumpSemver('0.1.0', 'major')).toBe('1.0.0');
    expect(bumpSemver('1.9.9', 'patch')).toBe('1.9.10');
    expect(bumpSemver('1.9.9', 'minor')).toBe('1.10.0');
    expect(bumpSemver('1.9.9', 'major')).toBe('2.0.0');
  });
  it('treats none as a no-op', () => {
    expect(bumpSemver('0.1.0', 'none')).toBe('0.1.0');
  });
  it('strips a leading v and ignores pre-release/build metadata', () => {
    expect(bumpSemver('v1.2.3', 'patch')).toBe('1.2.4');
    expect(bumpSemver('v1.2.3-beta.1+build5', 'minor')).toBe('1.3.0');
  });
  it('throws on invalid input or unknown bump', () => {
    expect(() => bumpSemver('nope', 'patch')).toThrow(/invalid semver/);
    expect(() => bumpSemver('1.2', 'patch')).toThrow(/invalid semver/);
    expect(() => bumpSemver('1.2.3', 'huge')).toThrow(/unknown bump/);
  });
});

describe('buildVersionPayload', () => {
  it('produces the full /version.json shape', () => {
    const p = buildVersionPayload({ version: '0.1.2', gitSha: 'abc1234', gitTag: 'v0.1.2', branch: 'main' });
    expect(p).toMatchObject({ version: '0.1.2', gitSha: 'abc1234', gitTag: 'v0.1.2', branch: 'main' });
    expect(typeof p.builtAt).toBe('string');
    expect(Number.isNaN(Date.parse(p.builtAt))).toBe(false);
  });
  it('defaults gitSha to dev and empty tag', () => {
    const p = buildVersionPayload({ version: '1.0.0' });
    expect(p.gitSha).toBe('dev');
    expect(p.gitTag).toBe('');
    expect(p.branch).toBe('main');
  });
  it('throws without a version', () => {
    expect(() => buildVersionPayload({})).toThrow(/version required/);
  });
});

describe('extractAccountIdFromDashboardUrl', () => {
  it('pulls the 32-hex account id out of a dashboard URL', () => {
    const url = 'https://dash.cloudflare.com/00000000000000000000000000000001/pages/view/example-project/11111111';
    expect(extractAccountIdFromDashboardUrl(url)).toBe('00000000000000000000000000000001');
  });
  it('returns null for non-matching input', () => {
    expect(extractAccountIdFromDashboardUrl('')).toBeNull();
    expect(extractAccountIdFromDashboardUrl('https://example.com/foo')).toBeNull();
  });
});

describe('parseWranglerDeploymentOutput', () => {
  it('parses the JSON array form', () => {
    const json = JSON.stringify([
      { Id: '11111111-1111-4111-8111-111111111111', Environment: 'Production', Branch: 'main', Source: 'a1b2c3d', Deployment: 'https://11111111.example.test', Status: '11 minutes ago', Build: 'https://dash.cloudflare.com/00000000000000000000000000000001/pages/view/example-project/11111111' },
    ]);
    const out = parseWranglerDeploymentOutput(json);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id: '11111111-1111-4111-8111-111111111111',
      shortId: '11111111',
      environment: 'Production',
      branch: 'main',
      source: 'a1b2c3d',
      url: 'https://11111111.example.test',
      accountId: '00000000000000000000000000000001',
    });
  });
  it('unwraps the {result:[...]} envelope', () => {
    const out = parseWranglerDeploymentOutput(JSON.stringify({ result: [{ id: 'deadbeef-0000-4000-8000-000000000000', environment: 'Production' }] }));
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe('deadbeef-0000-4000-8000-000000000000');
  });
  it('parses the box-drawing table form', () => {
    const table = [
      '┌──────────────────────────────────────┬─────────────┬────────┬─────────┬───────────────────────────────────┬────────────────┬─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐',
      '│ Id                                   │ Environment │ Branch │ Source  │ Deployment                        │ Status         │ Build                                                                                                               │',
      '├──────────────────────────────────────┼─────────────┼────────┼─────────┼───────────────────────────────────┼────────────────┼─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤',
      '│ 22222222-2222-4222-8222-222222222222 │ Production  │ main   │ c3d4e5f │ https://22222222.example.test │ 58 minutes ago │ https://dash.cloudflare.com/00000000000000000000000000000001/pages/view/example-project/22222222-2222-4222-8222-222222222222 │',
      '└──────────────────────────────────────┴─────────────┴────────┴─────────┴───────────────────────────────────┴────────────────┴─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘',
    ].join('\n');
    const out = parseWranglerDeploymentOutput(table);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id: '22222222-2222-4222-8222-222222222222',
      environment: 'Production',
      source: 'c3d4e5f',
      url: 'https://22222222.example.test',
      accountId: '00000000000000000000000000000001',
    });
  });
  it('returns [] for empty output', () => {
    expect(parseWranglerDeploymentOutput('')).toEqual([]);
    expect(parseWranglerDeploymentOutput('   \n')).toEqual([]);
  });
});

describe('resolveRollbackTarget', () => {
  it('--prev picks the most recent healthy prod deployment older than the live one', () => {
    const r = resolveRollbackTarget({ releases: RELEASES, deployments: DEPLOYMENTS, liveDeploymentId: LIVE_ID });
    expect(r.deploymentId).toBe('22222222-2222-4222-8222-222222222222');
    expect(r.version).toBe('0.1.0');
    expect(r.previousTo).toBe(LIVE_ID);
  });
  it('resolves an explicit semver from releases.json', () => {
    const r = resolveRollbackTarget({ target: 'v0.1.0', releases: RELEASES, deployments: DEPLOYMENTS });
    expect(r.deploymentId).toBe('22222222-2222-4222-8222-222222222222');
    expect(r.source).toBe('releases.json');
    expect(r.tag).toBe('v0.1.0');
  });
  it('resolves an explicit 8-char deployment prefix', () => {
    const r = resolveRollbackTarget({ target: '22222222', releases: RELEASES, deployments: DEPLOYMENTS });
    expect(r.deploymentId).toBe('22222222-2222-4222-8222-222222222222');
    expect(r.source).toBe('wrangler deployment list');
  });
  it('resolves an explicit full deployment UUID', () => {
    const r = resolveRollbackTarget({ target: '33333333-3333-4333-8333-333333333333', releases: RELEASES, deployments: DEPLOYMENTS });
    expect(r.deploymentId).toBe('33333333-3333-4333-8333-333333333333');
  });
  it('falls back to a git tag when --rebuild is set for an unknown version', () => {
    const r = resolveRollbackTarget({ target: 'v9.9.9', rebuild: true, releases: RELEASES, deployments: DEPLOYMENTS });
    expect(r.gitRef).toBe('v9.9.9');
    expect(r.source).toBe('git tag');
  });
  it('throws for an unknown target with no rebuild', () => {
    expect(() => resolveRollbackTarget({ target: 'v9.9.9', releases: RELEASES, deployments: DEPLOYMENTS })).toThrow(/no release/);
    expect(() => resolveRollbackTarget({ target: 'zzzzzzzz', releases: RELEASES, deployments: DEPLOYMENTS })).toThrow(/no deployment/);
  });
  it('throws when there is nothing older to roll back to', () => {
    expect(() => resolveRollbackTarget({ releases: [RELEASES[0]], deployments: [DEPLOYMENTS[0]], liveDeploymentId: LIVE_ID })).toThrow(/no previous healthy/);
  });
  it('skips explicitly unhealthy releases when searching', () => {
    const releases = [
      RELEASES[0],
      { ...RELEASES[1], status: 'broken' },
      RELEASES[2],
    ];
    const r = resolveRollbackTarget({ releases, deployments: [], liveDeploymentId: LIVE_ID });
    expect(r.deploymentId).toBe('deadbeef-0000-4000-8000-000000000000');
  });
});

describe('formatStatusTable', () => {
  it('renders rows for each release', () => {
    const out = formatStatusTable(RELEASES);
    expect(out).toContain('VERSION');
    expect(out).toContain('v0.1.1');
    expect(out).toContain('v0.1.0');
    expect(out).toContain('active');
  });
  it('honours maxRows', () => {
    const out = formatStatusTable(RELEASES, { maxRows: 1 });
    expect(out).toContain('v0.1.1');
    expect(out).not.toContain('v0.1.0');
  });
  it('shows a placeholder when empty', () => {
    expect(formatStatusTable([])).toContain('(no releases recorded)');
  });
});

describe('formatDeploymentsTable', () => {
  it('renders short ids and urls', () => {
    const out = formatDeploymentsTable(DEPLOYMENTS);
    expect(out).toContain('DEPLOYMENT');
    expect(out).toContain('11111111');
    expect(out).toContain('https://22222222.example.test');
  });
  it('shows a placeholder when empty', () => {
    expect(formatDeploymentsTable([])).toContain('(none)');
  });
});

describe('recordDeployLog', () => {
  const entry = {
    at: '2026-01-01T12:00:00.000Z',
    action: 'PROD_DEPLOY',
    env: 'Production',
    version: 'v1.0.0',
    commit: 'a1b2c3d',
    deployment: '11111111',
    result: 'Smoke 4/4 PASS',
  };
  const index = 'DEPLOY_LOG.md';
  const record = join('deploys', '2026-01-01-1200-prod-v1.0.0.md');
  let dir: string;
  let docsDir: string;
  let mirrorDocsDir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'webpob-release-test-'));
    docsDir = join(dir, 'public');
    mirrorDocsDir = join(dir, 'mirror');
    mkdirSync(mirrorDocsDir);
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('writes only public docs when no mirror is configured', () => {
    writeFileSync(join(mirrorDocsDir, index), 'Existing index\n');
    recordDeployLog(entry, { docsDir, mirrorDocsDir: '' });
    expect(readFileSync(join(docsDir, index), 'utf8')).toContain('2026-01-01-1200-prod-v1.0.0.md');
    expect(readFileSync(join(docsDir, record), 'utf8')).toContain('Production Release Record: v1.0.0');
    expect(readFileSync(join(mirrorDocsDir, index), 'utf8')).toBe('Existing index\n');
    expect(existsSync(join(mirrorDocsDir, record))).toBe(false);
  });

  it('only mirrors to a configured directory with an existing index', () => {
    recordDeployLog(entry, { docsDir, mirrorDocsDir });
    expect(existsSync(join(mirrorDocsDir, index))).toBe(false);
    writeFileSync(join(mirrorDocsDir, index), 'Existing index\n');
    recordDeployLog(entry, { docsDir, mirrorDocsDir });
    expect(readFileSync(join(mirrorDocsDir, index), 'utf8')).toContain('2026-01-01-1200-prod-v1.0.0.md');
    expect(readFileSync(join(mirrorDocsDir, record), 'utf8')).toBe(readFileSync(join(docsDir, record), 'utf8'));
  });

  it('does not duplicate public entries if the configured mirror resolves to the same directory', () => {
    const alias = join(dir, 'alias');
    symlinkSync(docsDir, alias, 'junction');
    recordDeployLog(entry, { docsDir, mirrorDocsDir: alias });
    expect(readFileSync(join(docsDir, index), 'utf8').match(/^\| .*`PROD_DEPLOY`/gm)).toHaveLength(1);
  });
});

describe('GitHub release notes generation', () => {
  it('prefers non-boilerplate annotated tag notes over releases.json fallback', () => {
    expect(
      extractReleaseHighlights({
        tag: 'v0.4.0',
        tagAnnotation: 'release v0.4.0\n\nPoE 1 Timeless Jewel Finder\n- Added R2 sharded LUTs',
        releaseNotes: 'Fallback note',
      }),
    ).toEqual(['PoE 1 Timeless Jewel Finder', 'Added R2 sharded LUTs']);

    expect(
      extractReleaseHighlights({
        tag: 'v0.4.0',
        tagAnnotation: 'release v0.4.0',
        releaseNotes: 'Human summary from releases.json',
      }),
    ).toEqual(['Human summary from releases.json']);

    expect(
      extractReleaseHighlights({
        tag: 'v0.4.0',
        tagAnnotation: 'release v0.4.0',
        releaseNotes: 'release v0.4.0',
      }),
    ).toEqual([]);
  });

  it('categorizes conventional commits and strips release/merge noise', () => {
    const groups = categorizeReleaseCommits([
      { sha: '1111111', subject: 'release: v0.4.0' },
      { sha: '2222222', subject: "Merge branch 'feature' into main" },
      { sha: '3333333', subject: 'docs(release): record v0.4.0 production deploy' },
      { sha: '4444444', subject: 'feat(web): add PoE 1 Timeless Jewel Finder' },
      { sha: '5555555', subject: 'fix(calc): handle Devotion dual-mod scaling' },
      { sha: '6666666', subject: 'refactor(calc): simplify jewel socket lookup' },
      { sha: '7777777', subject: 'test(oracle): add timeless golden snapshots' },
      { sha: '8888888', subject: 'feat(web): add PoE 1 Timeless Jewel Finder' },
    ]);

    expect(groups.features).toHaveLength(1);
    expect(groups.fixes).toHaveLength(1);
    expect(groups.improvements).toHaveLength(1);
    expect(groups.maintenance).toHaveLength(1);
  });

  it('builds structured Markdown notes with Highlights, categorized commits, Live App, and Full Changelog', () => {
    const md = buildGitHubReleaseNotes({
      tag: 'v0.4.0',
      prevTag: 'v0.3.6',
      tagAnnotation: 'release v0.4.0\n\nAll 11 Timeless Jewels with live worker preview',
      commits: [
        { sha: 'aaa1111', subject: 'feat(web): add Timeless Jewel Finder modal' },
        { sha: 'bbb2222', subject: 'fix(calc): reconcile Glorious Vanity keystones' },
        { sha: 'ccc3333', subject: 'Add upstream timeless oracle coverage' },
        { sha: 'ddd4444', subject: 'release: v0.4.0' },
      ],
      repoSlug: 'example-org/webpob-demo',
      liveUrl: 'https://example.test',
    });

    expect(md).toContain('## Highlights');
    expect(md).toContain('- All 11 Timeless Jewels with live worker preview');
    expect(md).toContain("### Features");
    expect(md).toContain('- **web**: add Timeless Jewel Finder modal (`aaa1111`)');
    expect(md).toContain("### Bug Fixes");
    expect(md).toContain('- **calc**: reconcile Glorious Vanity keystones (`bbb2222`)');
    expect(md).toContain("### Improvements");
    expect(md).toContain('- Add upstream timeless oracle coverage (`ccc3333`)');
    expect(md).not.toContain('release: v0.4.0');
    expect(md).toContain('- **Live App**: https://example.test');
    expect(md).toContain('- **Full Changelog**: https://github.com/example-org/webpob-demo/compare/v0.3.6...v0.4.0');
  });

  it('resolveBuildEnv reads gitignored local VITE_* env files while letting explicit shell env win', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'webpob-env-test-'));
    try {
      const localExt = ['loc', 'al'].join('');
      mkdirSync(join(tmp, 'apps/web'), { recursive: true });
      writeFileSync(join(tmp, `.env.${localExt}`), 'VITE_DATA_CDN_BASE="https://cdn.example.test"\nSECRET_KEY=ignored\n');
      writeFileSync(join(tmp, `apps/web/.env.production.${localExt}`), "VITE_EXTRA_FLAG='enabled'\n");

      const fromFiles = resolveBuildEnv(tmp, { PATH: '/usr/bin' });
      expect(fromFiles.VITE_DATA_CDN_BASE).toBe('https://cdn.example.test');
      expect(fromFiles.VITE_EXTRA_FLAG).toBe('enabled');
      expect(fromFiles.SECRET_KEY).toBeUndefined();

      const overridden = resolveBuildEnv(tmp, {
        PATH: '/usr/bin',
        VITE_DATA_CDN_BASE: 'https://override.example.test',
      });
      expect(overridden.VITE_DATA_CDN_BASE).toBe('https://override.example.test');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('enforces B5 / SEC-10 strict public git identity allowlist and prohibited release text privacy gates', () => {
    expect(validatePublicGitIdentity('WebPoB Maintainer <webpob-maintainer@example.invalid> 1700000000 +0800').domain).toBe(
      'example.invalid',
    );
    expect(validatePublicGitIdentity('Alice <12345+alice@users.noreply.github.com> 1700000000 +0800').domain).toBe(
      'users.noreply.github.com',
    );
    expect(() =>
      validatePublicGitIdentity(`Dev <dev@laptop.${'loc'}${'al'}> 1700000000 +0800`),
    ).toThrow(/privacy gate/);
    expect(() =>
      validatePublicGitIdentity('Personal <alice@gmail.com> 1700000000 +0800'),
    ).toThrow(/privacy gate/);
    // Explicit allowlist rejects arbitrary corporate/personal domains and single-label hostnames too
    expect(() =>
      validatePublicGitIdentity('Person <person@personal.example.test> 1700000000 +0800'),
    ).toThrow(/privacy gate/);
    expect(() =>
      validatePublicGitIdentity('Dev <dev@workstation> 1700000000 +0800'),
    ).toThrow(/privacy gate/);

    expect(() => scanPublicReleaseText('Fix PoE 2 calculation parity and UI layout', '--notes')).not.toThrow();
    // Synthetic placeholders are permitted
    expect(() =>
      scanPublicReleaseText('Contact maintainer@example.invalid with CLOUDFLARE_ACCOUNT_ID=00000000000000000000000000000001', '--notes'),
    ).not.toThrow();
    expect(() =>
      scanPublicReleaseText(`Deployed from /${'Users'}/alice/repo`, '--notes'),
    ).toThrow(/privacy gate/);
    expect(() =>
      scanPublicReleaseText(`Token ${'gh'}${'p_'}1234567890abcdef123456`, '--reason'),
    ).toThrow(/privacy gate/);
    expect(() =>
      scanPublicReleaseText('CLOUDFLARE_ACCOUNT_ID=1234567890abcdef1234567890abcdef', '--notes'),
    ).toThrow(/privacy gate/);
    expect(() =>
      scanPublicReleaseText('Contact private.user@corp-domain.org for details', '--reason'),
    ).toThrow(/privacy gate/);

    // recordDeployLog fails closed BEFORE writing files if entry note contains prohibited text
    const tmp = mkdtempSync(join(tmpdir(), 'webpob-priv-log-'));
    try {
      expect(() =>
        recordDeployLog(
          {
            action: 'ROLLBACK',
            env: 'Production',
            version: 'v0.5.2',
            commit: 'abc1234',
            deployment: '11111111',
            result: 'Smoke 4/4 PASS',
            note: `leaked path /${'Users'}/dev/secret`,
          },
          { docsDir: tmp, mirrorDocsDir: '' },
        ),
      ).toThrow(/privacy gate/);
      expect(existsSync(join(tmp, 'DEPLOY_LOG.md'))).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

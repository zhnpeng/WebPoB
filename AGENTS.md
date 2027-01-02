# AGENTS.md — `WebPoB` Engineering, Privacy, Testing & Release Standard

This document is binding for all AI Agents (Codex, Antigravity, Orca Workers) operating in the public `WebPoB` repository. Private data extraction, staging QA ops, and internal procedures live in the maintainer runbook outside this repo.

---

## 1. Repository Architecture & Boundaries

`WebPoB` is a **public Apache-2.0 open-source, zero-backend, bilingual (EN / ZH-CN) Path of Building web viewer & calculation engine** supporting both **Path of Exile 1** and **Path of Exile 2**.

| Path | Responsibility |
| :--- | :--- |
| `packages/core` | Shared TypeScript types (`BuildData`, `GameId`, `PassiveTreeData`, items, skills, calcs). |
| `packages/data` | Data contract loader (`manifest.json`), multi-version passive tree registry, dynamic class/ascendancy & gem/base/unique loaders. |
| `packages/i18n` | Bilingual `en` / `zh-CN` UI dictionaries, locale detection, `?lang=` override, and stat localization helpers. |
| `packages/codec` | PoB base64/zlib XML encode/decode, `pobb.in` / `poe.ninja` / pastebin share-link resolution, and character import. |
| `packages/calc` | Pure-TypeScript stat/DPS/EHP calculation engine, Web Worker entry, LuaJIT Oracle differential tests, and `poe.ninja` regression suite. |
| `apps/web` | React + Vite + Tailwind frontend, Canvas passive tree renderer, multi-spec tree diff, Service Worker (`public/sw.js`), and `_headers`. |
| `apps/web/functions/api/proxy.ts` | Cloudflare Pages Function CORS proxy for live `pobb.in` / `poe.ninja` imports. |
| `apps/web/public/data/` | Versioned static JSON contract (`manifest.json`, trees, classes, gems, bases, uniques, ascendancy art). |
| `scripts/` | Public verification & release tooling (`verify-ninja-e2e.mjs`, `release.mjs`, `release.test.ts`, `sync-data/`, `oracle-diff/`). |

### Single-Repo Domain Isolation (`poe1/` vs `poe2/`)

Game-specific modules and tests are physically isolated into symmetric `poe1/` and `poe2/` subdirectories while shared infrastructure and flat static data contracts (`apps/web/public/data/`) remain unchanged:

- **Domain Directories**: `packages/calc/src/{poe1,poe2}`, `packages/codec/src/poe2`, `apps/web/src/components/{poe1,poe2}`, and `apps/web/src/utils/{poe1,poe2}`.
- **Hard Import Boundary (TypeScript AST Gate)**: `packages/calc/src/domainBoundary.test.ts` uses the TypeScript Compiler API (`ts.createSourceFile`) with automatic recursive discovery under `packages/*/src` and `apps/*/src` to enforce zero cross-game imports (`poe1/` MUST NEVER import `poe2/`, and `poe2/` MUST NEVER import `poe1/`). Package entry barrels (`packages/*/src/index.ts`) preserve backward-compatible public exports.
- **Runtime Parser Routing**: `packages/calc/src/modParser.ts` routes rule tables by `opts?.game` — `game: 'poe1'` executes only `COMMON + POE1_EXTRA_MOD_RULES` and `game: 'poe2'` executes only `COMMON + POE2_EXTRA_MOD_RULES`, preventing cross-game rule drift.
- **PoE 2 `1.0` Extension Entrypoints**: All new PoE 2 `1.0`-only mechanics, data tables, UI components, and tests MUST be added under `poe2/` directories so PoE 1 remains unaffected, using the dedicated PoE 2 calc & frontend modules:
  - `packages/calc/src/poe2/modParserPoe2.ts`
  - `packages/calc/src/poe2/ascendancyModsPoe2.ts`
  - `packages/calc/src/poe2/uniqueMechanicsPoe2.ts`
  - `packages/calc/src/poe2/jewelAndTreePoe2.ts`
  - `apps/web/src/utils/poe2/poe2JewelSockets.ts` (routed via `apps/web/src/utils/jewelSockets.ts`)
- **Single-Game & Live-Lua Verification Commands**
  - `pnpm test:poe1` / `pnpm test:poe2` run the selected game's Vitest suites with the domain boundary, no-auto-reload, and parser scoping AST guards.
  - `pnpm test:poe1:full` / `pnpm test:poe2:full` also run shared Vitest suites.
  - `pnpm test:auto` selects verification from changes since the merge base with `main` and working tree changes. Use `pnpm test:auto --base <ref>` to choose a different comparison ref. Vitest flags such as `--reporter=dot` can be passed directly or after `--`, and positional file filters are strictly intersected with the active game scope. Docs-only changes run changelog hygiene when `apps/web/changelog.json` changes. A single-game change runs that game's suites and the mandatory guards. Shared changes, changes to both games, and an empty change list run full Vitest.
  - `pnpm test` runs the full offline unit, golden-snapshot, and contract suites without spawning live LuaJIT subprocesses. Run `pnpm test:live-lua` (`WEBPOB_LIVE_LUAJIT=1 vitest run scripts/oracle-diff scripts/sync-data`) when modifying `scripts/sync-data/`, `scripts/oracle-diff/`, or upstream PoB export or oracle harnesses, and when generating new LuaJIT goldens.
  - `pnpm test:e2e:ninja:poe1` / `pnpm test:e2e:ninja:poe2` run the full Ninja E2E checks for the selected game. The `pnpm test:e2e:ninja -- --game poe1` / `pnpm test:e2e:ninja -- --game poe2` forms remain available.
  - `pnpm test:e2e:ninja:smoke:poe1` / `pnpm test:e2e:ninja:smoke:poe2` run the smoke tier for the selected game.
  - `pnpm test:e2e:experience:poe1` / `pnpm test:e2e:experience:poe2` run the build experience checks for the selected game.

### Core Engineering Invariants

1. **Dual-Game & Bilingual Parity**: Every user-facing feature MUST work for both PoE 1 and PoE 2, and support both `en` and `zh-CN` (never render raw English keys or PoE 2 `[Key|Display]` markup in `zh-CN` UI/drawers; always honor `statsZh` when present).
2. **Mobile & Desktop RWD**: UI changes MUST remain clean at Desktop (`1440×860`) and Mobile (`390×844`) with zero horizontal overflow (`scrollWidth <= clientWidth`).
3. **Backward-Compatible Data Contract**: Never remove or break existing versioned passive tree entries in `apps/web/public/data/manifest.json` — historical shared build URLs depend on them.
4. **Cache Hygiene**: Keep `apps/web/public/sw.js` Network-First for `/data/*` and bump the SW cache version whenever caching strategy changes; keep `/version.json` `Cache-Control: no-store` in `apps/web/public/_headers`.
5. **Cloudflare Pages Function Integrity**: Never deploy `apps/web/dist` from the repo root (`wrangler pages deploy` MUST run from `apps/web` via `scripts/release.mjs`, otherwise `/api/proxy` is dropped).
6. **Zero Silent Auto-Reload & Zero Background Update Probing (P0 Data-Safety Invariant)**: Never trigger an automatic `window.location.reload()` / navigation, never poll `/version.json` in the background (timers, `visibilitychange`, `online`, `focus`), and never call `self.skipWaiting()` / `self.clients.claim()` or listen to `controllerchange` to hijack an active editing session. Version update checks MUST be strictly manual (explicit user click), and any refresh MUST flush and preserve active build drafts first. Enforced permanently by the TypeScript AST guard in `apps/web/src/utils/noAutoReloadGuard.test.ts`.

### Parallel Multi-Worker Execution Discipline (Speed & Throughput)

To maximize delivery speed on multi-module features, dual-game work, and complex bug fixes without sacrificing engineering rigor:

1. **Fan Out Multiple `codex` Workers by Default**: Whenever a task naturally decomposes into 2 or more independent tracks (e.g., data pipeline/loaders, localization, frontend layout, calculation logic, or test suites), proactively dispatch multiple concurrent `codex` workers in parallel (in isolated child worktrees for write tracks) rather than executing sequentially in a single agent loop.
2. **Enforce Disjoint File Ownership & Explicit Contracts**: Before dispatching write workers, lock shared TypeScript types, JSON schemas, and `data-testid`/API contracts up front, and assign strictly non-overlapping file paths to each worker so merges stay conflict-free.
3. **Parallelize Research and Reuse Independent Reviews by Commit SHA.** Use parallel read-only workers for upstream PoB data auditing and codebase exploration.
   - Get one independent read-only `codex` approval per code change. Reuse an `APPROVED (0 P0 / 0 P1)` review on the handed-off branch's tip SHA when the branch merges cleanly into `main` and any additional edits are confined to `apps/web/changelog.json` and verified by `changelogHygiene.test.ts`.
   - When conflict resolution or post-merge fixes change code, review only the new merge or fix diff. Complete every code review before deploying to Staging.
4. **Single-Point Integration & Full Gate**: The lead coordinating agent integrates all worker branches/patches, resolves cross-module edges, runs the full Verification Matrix (§3), enforces the Privacy Gate (§2), and keeps git history clean.

---

## 2. Mandatory Privacy, PII & Secret Leak Gate

Because `WebPoB` is a **public open-source repository**, every AI Agent MUST pass every check below before any commit, tag, release, or push:

### 2.1 Public Git Identity Check
```bash
git var GIT_AUTHOR_IDENT
git var GIT_COMMITTER_IDENT
```
- Both MUST show a public maintainer identity or GitHub `noreply` address (e.g., `<id>+<handle>@users.noreply.github.com` or `WebPoB Maintainer <webpob-maintainer@example.invalid>`).
- **Never** commit or tag with a local OS username, `.local` hostname, or personal email. Fix with `git config --local user.name` and `git config --local user.email` first.

### 2.2 Zero-Tolerance Prohibited Content
Across **all** tracked code, test fixtures, docs, commit messages, release `--notes`, and rollback `--reason`:
- Local filesystem paths, machine hostnames (`.local`), or personal usernames/emails.
- Real cloud account IDs (e.g., 32-hex Cloudflare Account IDs), API tokens, OAuth tokens, cookies, `.env*` / `.dev.vars*`, `.npmrc`, or private keys. Tests and docs MUST use synthetic placeholders (`00000000000000000000000000000001`, `11111111-1111-4111-8111-111111111111`, `example.test`).
- Private repository names, internal staging/ops URLs, or hardcoded sibling paths (log mirroring is strictly opt-in via `WEBPOB_RELEASE_MIRROR_DOCS_DIR`).
- Unredacted screenshots, recordings, or browser dumps containing personal bookmarks, emails, or accounts.

### 2.3 Safe Staging & Staged-Diff Scan
- **Never** run `git add -A` or `git add .` blindly. Stage explicit paths and review `git status -s` + `git diff --cached --stat`.
- Run this scan on staged additions before every commit (excluding documentation regex examples):
```bash
git diff --cached --unified=0 -- ':!AGENTS.md' \
  | grep -E '^\+[^+]' \
  | grep -nE '(/Users/|/home/|C:\\Users\\|\.local\b|dash\.cloudflare\.com/[0-9a-f]{32}|gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|AKIA[0-9A-Z]{16}|BEGIN .*PRIVATE KEY)' \
  && echo "FAIL: potential privacy/secret leak in staged diff" && exit 1 \
  || echo "PASS: staged diff privacy scan clean"
```

### 2.4 Leak Response Protocol
If personal metadata or a secret is ever committed to a public branch or tag:
1. **Stop immediately** — do not push additional commits on top.
2. **Rotate any exposed credential/token first.**
3. Scrub affected commits and tags cleanly, re-verify `git log --all` and remote refs, and confirm local `.git/config` identity before pushing.

---

## 3. Verification Matrix (Mandatory Before Merge / Release)

| Change Scope | Required Checks |
| :--- | :--- |
| **Game-isolated PoE 1 change (local, before merge)** | `pnpm typecheck && pnpm test:poe1:full && pnpm build` + `pnpm test:e2e:ninja:smoke:poe1 -- --include <impacted-fn-checks>` + `pnpm test:e2e:experience:poe1` |
| **Game-isolated PoE 2 change (local, before merge)** | `pnpm typecheck && pnpm test:poe2:full && pnpm build` + `pnpm test:e2e:ninja:smoke:poe2 -- --include <impacted-fn-checks>` + `pnpm test:e2e:experience:poe2` |
| **Shared-core or dual-game change (local, before merge)** | `pnpm typecheck && pnpm test && pnpm build` + the targeted Ninja smoke and scoped Experience commands above for both games |
| **Conflict-free merge of an already-verified branch with edits confined to `apps/web/changelog.json`** | Run `changelogHygiene.test.ts` and `pnpm build` locally before Staging. |
| **ANY release to Production (code, UI, or data)** | Applicable local checks and a **mandatory deploy to Staging via the maintainer runbook**. Staging QA runs the authoritative full Ninja and Experience E2E suites once per commit and must report `READY TO RELEASE` before proposing or running `pnpm release:deploy` (unless the user explicitly approves an emergency bypass). |
| **Docs-only (`*.md`)** | Verify relative Markdown links + Privacy Gate (§2) |

The game-isolated gate relies on `packages/calc/src/domainBoundary.test.ts` to enforce game boundaries. Each `:full` script runs the selected game's suites and all shared suites. During iteration, `pnpm test:poe1` or `pnpm test:poe2` can be paired with `pnpm test:changed` for the files under development.

Major and minor releases require full typecheck, Vitest, and build results. See §4.1 for reuse of verification on the same commit.

Use `BASE_URL=http://127.0.0.1:4173` for local E2E. Reserve the full `pnpm test:e2e:ninja` and `pnpm test:e2e:experience` runs for Staging QA. The Ninja E2E gate verifies Desktop `1440×860` and Mobile `390×844` with zero console/page errors and zero horizontal overflow.

### 3.1 Mechanism-Layer & Bug-to-Regression Standard (Binding)

Modeled on upstream PathOfBuilding's `spec/System/` architecture plus WebPoB's real-build Oracle benchmark corpus, **every bug fix and new game mechanic MUST leave behind permanent automated regression coverage**:

1. **Bug-to-Regression Rule (Zero Exceptions)**:
   - **Calculation, Mod-Parsing, Equipment-Slot, or Codec Bug**: MUST add **both**:
     1. A minimal, deterministic mechanism unit test in `packages/calc/src/mechanicsRegression.test.ts` (or the relevant `packages/codec/src/*.test.ts`) using synthetic items/mods/keystones with zero noise.
     2. An upstream PoB1/PoB2 LuaJIT-verified golden snapshot in `scripts/oracle-diff/src/benchmarks.ts` + `fixtures/oracle/snapshots.json` (`oracle.test.ts` parity `≤ 0.5%`). When triggered by a real community build, also append the verified build to the control-plane regression shard (`state/oracle-corpus/{poe1,poe2}-regression-bugs.json`).
   - **UI, Import, i18n, or RWD Bug**: MUST add a targeted unit test (e.g., `apps/web/src/utils/*.test.ts`) or functional assertion in `scripts/verify-ninja-e2e.mjs`.
2. **Three-Layer Testing Pyramid**:
   - **Layer 1 — Mechanism Unit Suite (`packages/calc/src/mechanicsRegression.test.ts`)**: Fast, isolated, deterministic checks covering core PoE 1 & PoE 2 mechanics (slot/weapon rules, keystones, pool conversions, resist/block/suppression caps, crit/accuracy/conversion chains, ailments/impale, Spirit/weapon sets, EN/ZH-CN/ZH-TW parity).
   - **Layer 2 — Golden Upstream-PoB Oracle Snapshots (`fixtures/oracle/snapshots.json`)**: Minimal XML benchmarks locked to upstream PoB1/PoB2 LuaJIT ground truth.
   - **Layer 3 — Real Endgame & Bug-Regression Corpus (`state/oracle-corpus/`)**: Multi-mechanic real community builds catching cross-system interaction drift.
3. **Semantic-Flag First for Special Uniques**: Follow upstream PoB's `ModParser → semantic Flag / Condition / DisablesItem → CalcSetup / ItemsTab / CalcPerform` pipeline. Never scatter unique-name string hacks when a modifier text can be modeled as a reusable semantic flag.

---

## 4. Production Release & Rollback SOP

### 4.1 Production Release (Strict Staging-First Gate)
1. **Mandatory Staging Gate First (Hard Blocker)**: Before proposing or running `pnpm release:deploy` for **any** code, UI, or data release, you MUST first finalize the upcoming version entry in `apps/web/changelog.json`, deploy to Staging via the maintainer runbook, verify the QA gate reports `READY TO RELEASE` (`overallReady: true`), record the staging deploy, and let the user verify Staging. **Never skip Staging and jump straight to production deployment.**
2. **Player-Facing Changelog Review at Staging (Mandatory)**:
   - Write `apps/web/changelog.json` before Staging deploy so the upcoming notes are live on Staging and checked by `apps/web/src/utils/changelogHygiene.test.ts`.
   - Keep entries player-facing: detail user-reported bug fixes and new features, summarize internal calculation accuracy fixes concisely, align skill/passive/item names with official in-game localization, and never mention internal tooling, upstream repository names/PRs, or raw internal identifiers.
   - **Always display the upcoming version's full `apps/web/changelog.json` content (full `zh-CN` copy, plus `zh-TW` / `en` confirmation) directly in the Staging verification report to the user**, so the user can review the changelog wording together with Staging before approving Production release.
3. **Pre-Flight**: Confirm clean working tree (`git status`), verified public Git identity (§2.1), staged-diff privacy scan (§2.3), and 100% passing checks (§3).
4. **Deploy Exclusively via Release CLI with Auto-Rollback**:
   ```bash
   # Use --bump patch | minor | major
   pnpm release:deploy -- --bump patch --notes "<concise public release notes>" --auto-rollback
   ```
   When `HEAD` on `main` is the exact commit SHA that passed full `pnpm typecheck && pnpm test` and Staging QA (`READY TO RELEASE`), you may reuse those results during tag and deploy with the command below. The release CLI still builds the app.

   ```bash
   pnpm release:deploy -- --bump patch --skip-tests --notes "<concise public release notes>" --auto-rollback
   ```
5. **Verify & Push**: Confirm post-deploy smoke checks pass (`4/4 PASS`), review generated `releases.json`, `docs/DEPLOY_LOG.md`, and `docs/deploys/<record>.md`, commit if needed, and push:
   ```bash
   git push origin main --follow-tags
   ```

### 4.2 Emergency Rollback (< 10s Mitigation)
If production shows runtime errors, broken imports, localization regressions, or calculation faults, **roll back first and investigate second**:
```bash
# Instant rollback (< 2s via Cloudflare Pages Rollback API, no rebuild):
pnpm release:rollback -- --prev --reason "<concise public incident reason>"

# Target a specific version tag or deployment ID:
pnpm release:rollback -- v0.2.0 --reason "<concise public incident reason>"

# Fallback if historical deployment was pruned (clean git worktree rebuild):
pnpm release:rollback -- v0.2.0 --rebuild --reason "<concise public incident reason>"
```
After rollback, verify `pnpm release:status` and `pnpm release:smoke`, then commit and push `releases.json`, `docs/DEPLOY_LOG.md`, and the generated `docs/deploys/<record>.md`.

---

## 5. Deploy & Rollback Documentation Standard

- **`docs/DEPLOY_LOG.md` is strictly an index table.** Every release (`PROD_DEPLOY` / `PREVIEW_DEPLOY`) and rollback (`ROLLBACK` / `AUTO_ROLLBACK`) MUST have its own standalone Markdown record under `docs/deploys/`.
- `scripts/release.mjs` generates the record and updates the index automatically (and mirrors to a separate ops docs directory only when `WEBPOB_RELEASE_MIRROR_DOCS_DIR` is explicitly set and contains an existing `DEPLOY_LOG.md`).
- **File Naming Convention**:
  - Production release: `docs/deploys/YYYY-MM-DD-HHMM-prod-vX.Y.Z.md`
  - Preview deploy: `docs/deploys/YYYY-MM-DD-HHMM-preview-<version>.md`
  - Manual rollback: `docs/deploys/YYYY-MM-DD-HHMM-rollback-vX.Y.Z.md`
  - Auto rollback: `docs/deploys/YYYY-MM-DD-HHMM-auto-rollback-vX.Y.Z.md`

### Release Record Template (`PROD_DEPLOY`)

````markdown
# Production Release Record: v0.2.2

- **Timestamp (UTC)**: 2026-11-27T08:30:00Z
- **Action**: `PROD_DEPLOY`
- **Environment**: Production (`https://webpob.pages.dev`)
- **Version / Tag**: `v0.2.2`
- **Commit**: `abc1234`
- **Deployment**: `11111111` (`https://11111111.webpob.pages.dev`)
- **Smoke Result**: Smoke 4/4 PASS

## Summary

- Concise summary of user-facing changes included in this release.

## Smoke Check Details

- `root-html`: HTTP 200 text/html
- `version-json`: v0.2.2 (`sha=abc1234`)
- `proxy-function`: HTTP 200 text/plain
- `poe2-tree`: 4524 nodes

## Rollback Command

```bash
pnpm release:rollback -- v0.2.1 --reason "<incident reason>"
```
````

### Rollback Record Template (`ROLLBACK` / `AUTO_ROLLBACK`)

```markdown
# Rollback Record: Revert to v0.2.1

- **Timestamp (UTC)**: 2026-11-27T09:15:00Z
- **Action**: `ROLLBACK`
- **Environment**: Production (`https://webpob.pages.dev`)
- **Replaced Deployment**: `11111111` (`v0.2.2`)
- **Restored Target**: `v0.2.1` (`b2c3d4e` / Deployment `22222222`)
- **Method**: `instant` (Cloudflare Pages Rollback API)
- **Post-Rollback Smoke**: Smoke 4/4 PASS

## Reason & Postmortem

- **Trigger / Impact**: Concise incident summary.
- **Root Cause**: Technical root cause or `TBD — under investigation`.
- **Follow-up Fix**: Planned fix & verification steps before re-releasing.
```

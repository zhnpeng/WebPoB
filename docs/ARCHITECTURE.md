# WebPoB architecture

WebPoB is a browser application for PoE 1 and PoE 2 with a TypeScript calculation engine, versioned static game data and restricted edge services. Build calculation and local persistence run in the client; network imports and some assets require external services. There is no application backend that stores users' build libraries.

## Module boundaries

| Module | Contract |
| --- | --- |
| `packages/core/src` | Canonical game/build/tree/item/skill/modifier/output types. IDs are independent of display language. |
| `packages/data/src` | Rulesets, manifest resolution, game/version tree registry, game tables and locale overlays. |
| `packages/i18n/src` | UI dictionaries, locale detection, stat normalization and display localization. |
| `packages/codec/src` | PoB base64/zlib/XML, share-link resolution, pasted items and character import; PoE 2 import modules live under `poe2/`. |
| `packages/calc/src` | Shared calculation pipeline plus symmetric `poe1/` and `poe2/` mechanics. |
| `apps/web/src` | React UI, store, Canvas tree, IndexedDB persistence and worker clients. |
| `apps/web/functions/api` | Production edge endpoints, including the import proxy and Timeless LUT gateway. |
| `apps/web/tooling/localEdgeRoutes.ts` | Node/Web transport adapter for Vite development and preview; delegates proxy policy to the production Function. |

Game-specific code under `poe1/` and `poe2/` must not import the other domain. The recursive TypeScript AST gate in [domainBoundary.test.ts](../packages/calc/src/domainBoundary.test.ts) enforces that boundary. Public package barrels preserve shared entry points. New PoE 2 mechanics belong in the PoE 2 modules, not in PoE 1 rules.

## Data and historical tree resolution

[manifest.json](../apps/web/public/data/manifest.json) is the public versioned data contract. It maps each game to its latest tree and historical version files, plus classes, gems, bases, uniques, localization and other datasets. Keep existing historical entries: old build links depend on them.

The frontend stages data loading to avoid fetching every dataset on first paint. `loadOfficialTree(game, basePath, treeVersion)` resolves the requested version through the manifest. `registerTreeData` retains multiple versions per game, while `getTreeForGame(game, treeVersion)` selects an exact registered version when available. A historical load does not change the manifest's latest version.

Lookup can fall back to a loaded official tree, then a sample tree, when the requested version is unavailable; loaders can also reject when no suitable official data can be loaded. A returned tree or a cleared loading flag alone is therefore insufficient evidence of an exact, ready calculation. Consumers that require numerical comparisons must validate the requested/resolved game, version, data and result context.

Data fetches use the manifest/hash contract and optional `VITE_DATA_CDN_BASE` configuration. Vite retains the configured CDN preconnect hint, existing chunk boundaries and browser item-template stubbing in both main and worker bundles. The Service Worker uses Network-First for `/data/*`; changing that strategy requires a cache-version bump. [\_headers](../apps/web/public/_headers) keeps `/version.json` uncached. Offline operation depends on assets already fetched.

## Async browser execution

[calc.worker.ts](../apps/web/src/workers/calc.worker.ts) and [calcWorkerClient.ts](../apps/web/src/workers/calcWorkerClient.ts) handle calculation, candidate evaluation, node power and other numerical jobs outside React's main thread. The worker loads/registers its own required data; main-thread data registration does not hydrate a separate worker automatically. Requests have IDs and errors, and active-build updates use latest-request ordering.

[importPob.worker.ts](../apps/web/src/workers/importPob.worker.ts) and its client perform asynchronous import work. Heavy engine paths stay out of UI presentation components; the `@webpob/calc/lite` entry supplies lightweight initial output/diagnostic helpers rather than a synchronous replacement calculation.

The store exposes calculation readiness separately from data loading. Consumers must hide stale numeric results while a relevant calculation is pending or has failed. New reference or candidate flows must preserve the active build and establish their own coherent input/result baseline; an existing request-ID check alone does not prove that every consumer has validated all context. The shared candidate service validates both fresh batch outputs against their captured builds with `verifiedOutputContext`, requires equal nonnull data revisions and finite displayed metrics, and permits optional caller guards only as additional restrictions. Reference, scenario and candidate UI use monotonic store-observation epochs so synchronous state round trips cannot republish stale work. Missing or unavailable contexts, historical fallbacks and active unversioned R2 assets with `DATA_REVISION_UNKNOWN` withhold numeric comparisons; compatible item editing and saving remain available.

## Calculation and modifier recognition

The current engine composes modules rather than embedding all formulas in one file:

1. `modParser.ts` normalizes and parses text with provenance. It selects common plus game-specific rules and reports `matched`, `ignored` or `unsupported` together with the recognized layer.
2. `calcSetup.ts` builds the active setup from class/level, tree allocations, weapon sets, items, local properties, jewels, skills and configuration. Dedicated game modules handle special mechanics.
3. `calcDefence.ts` and `calcOffence.ts` calculate supported defensive/offensive outputs; `calcBreakdown.ts` assembles source breakdowns.
4. `engine.ts` orchestrates output, prepared candidate runners and PoE 2 skill/weapon selection. `calcCoverage.ts` optionally reports scanned modifier recognition.

`CalcOutput.coverage?` preserves `totalLines`, `parsedLines` and `unparsedMods`. The existing collector also supplies optional parser `layerCounts`. These are scan diagnostics, not applied-contribution tracing. Local resolution, structured passive mappings and special routes can contribute outside ordinary text parsing. A recognized line is not proof of numerical application, and an unsupported line is not proof of exclusion from every engine route. Language normalization is covered by selected parity tests; it does not guarantee universal accuracy for arbitrary translations.

### Optional detailed evidence

The additive detailed-evidence contract is optional and must remain backward compatible with results containing only the existing summary. The collector supplies optional `coverage.details?` with `entries`, `omittedKnownEntries` and `limitations`. Each evidence entry identifies `category`, `source`, `sourceId`, `original`, `canonical`, `occurrences`, `status` and `reason`, with optional `textOrigin`, `effective`, `parserStatus` and `layer`.

The verified status vocabulary is `recognized`, `local`, `structured`, `special-route`, `inactive`, `context-limited`, `unknown` and `ignored`. `textOrigin` distinguishes `input`, `effective` and `generated` text; it must not invent a link back to imported source text. Unknowns are retained, while bounded known evidence reports omissions explicitly. These labels describe scan evidence, not accuracy, full mechanic support or applied-effect percentages.

A detailed panel must consume worker-produced metadata with `{ coverage, ready, locale }` and hide stale totals/evidence while unready. It must not run a second synchronous engine calculation. Complete gem/config/actor, direct-mod, scaling, radius and transformation contribution tracing remains outside the scan. `CalculationCoveragePanel` is mounted in Calcs after its heading and before the main skill damage table, with `ready={calcReady && !dataLoading}`. Pending renders hide stale evidence. Existing advanced damage, defence and source tables remain available.

## Import transport and edge policy

[proxy.ts](../apps/web/functions/api/proxy.ts) owns the production import policy: standard HTTPS authorities without URL credentials/custom ports, allowlisted GET providers and redirect destinations, a dedicated read-only public WeGame POST endpoint list, bounded bodies and deadlines, safe response MIME types and cache/security headers. It constructs upstream headers instead of forwarding browser cookies or authorization. Provider challenge responses remain distinguishable for import error handling.

Vite dev and preview both attach the same adapter before SPA fallback. It handles `/api/proxy` with trailing slashes, leaves unrelated/nested paths to Vite, converts Node headers/method/body into a Web `Request`, invokes the production Function, then copies the status and permitted response headers/body back to Node. It drops transport content-length/encoding metadata when converting responses. It also serves local `/version.json` and emits the build's static version asset.

The adapter caps buffered input at 64 KiB; the Function retains its tighter public POST limit and upstream response limits. Oversized input receives JSON without deliberately resetting the socket. Request errors and client abort/close are handled; late responses are discarded and unexpected transport failures return stable JSON without internal exception text. The adapter aborts its Web request signal on disconnect; the production handler owns upstream cancellation/deadline behavior, so disconnect does not promise immediate cancellation of every upstream operation.

The existing Timeless local asset route is registered independently in both modes. It uses an explicitly configured directory and validates shard keys; the production gateway remains a separate edge Function. [viteLocalEdgeRoutes.test.ts](../scripts/viteLocalEdgeRoutes.test.ts) exercises both proxy hooks with actual local HTTP traffic and synthetic upstream responses, while [edgeSecurity.test.ts](../apps/web/src/utils/edgeSecurity.test.ts) retains production security checks. There is no second adapter allowlist.

## Localization and current UI scope

English and Simplified Chinese are supported across both games; Traditional Chinese overlays and UI dictionaries are also available. Canonical IDs stay stable, while labels and stat text use localized data and `statsZh`/`statsZhTw` when available. PoE 2 `[Key|Display]` syntax must be cleaned before display. A normalized English parser input is not a substitute for localized presentation.

Current workflows include multi-spec tree comparison, equipment candidate comparison, realm-aware rare/weighted trade helpers and game-specific jewel tooling. Tencent PoE 2 trade is supported. Overview shows current character, skill and equipment context with canonical-ID `GemIcon` artwork and source-inspector links. Compare retains a frozen session reference while the user edits through other routes, imports references through isolated hydrated workers and never replaces the active build/history. Mobile bottom navigation and More preserve access to all workspaces and modal focus. Equipment, jewel and nested gear-drawer comparisons share the same fail-closed batch validation and immutable candidate source handling. The manifest-declared revision tuple identifies loaded data, rather than independently hashing browser responses or certifying numeric accuracy. The worker emits `dataRevision` as a `manifest-v1` tuple containing the schema version and complete sorted manifest hash inventory, independent of the request-specific dependency subset; each applicable asset also carries its observed manifest `hash`. Both comparison consumers require equal generations and validate every applicable asset hash against that generation. Legacy subset tuples or missing/conflicting asset evidence withhold numbers. Generation construction is cached with mutation checks, and parsed verification is bounded to eight cached generations; the larger transport payload is a deliberate correctness tradeoff. Candidate previews and actual saves share pure item/socket transitions and active-set normalization, including flask activation, engine Historic identity and existing jump/cluster policy; only store actions persist history and schedule calculations. Official tree catalogs remain version-specific; historical and replaced passives keep truthful vector fallbacks. Gem artwork is a local, optional canonical-ID sidecar, with localized fixed-slot fallbacks for unknown or failed images.

## Verification and release boundaries

Deterministic mechanism tests, selected upstream LuaJIT golden snapshots and real-build regressions serve different purposes. The [Oracle suite](../packages/calc/src/oracle.test.ts) checks fields/tolerances for the stored [benchmark definitions](../scripts/oracle-diff/src/benchmarks.ts); it does not certify every mechanic or version. Ordinary tests do not regenerate upstream snapshots. New calculation bugs require permanent mechanism and upstream-verified golden coverage under [AGENTS.md](../AGENTS.md).

Run `pnpm typecheck`, `pnpm test` and `pnpm build` before code commits, plus the full [Ninja E2E](../scripts/verify-ninja-e2e.mjs) suite and `pnpm test:e2e:experience` ([maintained experience matrix](../scripts/verify-build-experience.mjs)) for integrated UI/import changes. Required desktop/mobile dimensions are 1440×860 and 390×844 with no horizontal overflow or console/page errors. Public identity, explicit staging and privacy checks are separate mandatory gates.

Production release is staging-first: deploy staging, obtain **READY TO RELEASE** (`overallReady: true`), record it and allow maintainer verification before proposing/running `pnpm release:deploy`. Use the release CLI with auto-rollback, which deploys from `apps/web` to include Functions. [DEPLOY_LOG.md](./DEPLOY_LOG.md) indexes separate generated release/rollback records. Do not bypass the CLI with a raw static-directory deployment.
